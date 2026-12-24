"""Goodwill API (FastAPI). Holds the rules and every secret key; the front end talks only to this
server and to Supabase login. Run locally: uvicorn main:app --reload  (settings in .env, see .env.example)"""
import json, os, time
from collections import defaultdict, deque
from datetime import datetime, timezone

import httpx, jwt, psycopg, stripe
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

import rules

load_dotenv()
E = os.environ.get
stripe.api_key = E('STRIPE_SECRET_KEY')
AREAS = {'altstadt', 'stadtfeld-o', 'stadtfeld-w', 'sudenburg', 'buckau', 'neustadt', 'cracau', 'reform'}  # src/orders/flow.js
STT_MODEL, LLM_MODEL = 'voxtral-mini-transcribe-3', 'mistral-small-latest'
MISTRAL = 'https://api.mistral.ai/v1'

app = FastAPI(title='Goodwill API')
app.add_middleware(CORSMiddleware, allow_origins=[E('APP_URL', 'http://localhost:5173')],
                   allow_methods=['GET', 'POST'], allow_headers=['Authorization', 'Content-Type'])


# ---------- plumbing: database, login token, rate limit, audit log ----------
def db():
    # shortcut: one connection per request; put a pool (psycopg_pool) in front when traffic grows past the pilot
    with psycopg.connect(E('DATABASE_URL'), row_factory=dict_row) as c:
        yield c


_jwks = None
def signing_key(token: str):
    global _jwks
    _jwks = _jwks or jwt.PyJWKClient(E('SUPABASE_URL', '') + '/auth/v1/.well-known/jwks.json')
    return _jwks.get_signing_key_from_jwt(token).key


def uid(authorization: str = Header('')) -> str:
    """Checks the Supabase login token on every request."""
    token = authorization.removeprefix('Bearer ').strip()
    try:
        return jwt.decode(token, signing_key(token), algorithms=['ES256', 'RS256'], audience='authenticated')['sub']
    except Exception:
        raise HTTPException(401, 'not logged in')


def profile(c, user: str, *roles):
    p = c.execute('select * from profiles where id = %s', (user,)).fetchone()
    if not p or (roles and p['role'] not in roles):
        raise HTTPException(403, 'wrong role')
    return p


_hits = defaultdict(deque)
def limit(user: str, what: str, n: int, per_s: int = 60):
    # shortcut: counts per server process; move to the database or Redis when running more than one instance
    q, now = _hits[(user, what)], time.time()
    while q and q[0] < now - per_s:
        q.popleft()
    if len(q) >= n:
        raise HTTPException(429, 'too many requests, please wait a minute')
    q.append(now)


def move(c, oid, to: str, actor, frm: tuple, note=None, **sets):
    """The only way an order changes state: locks the row, checks the old state, writes the audit log."""
    o = c.execute('select * from orders where id = %s for update', (oid,)).fetchone()
    if not o:
        raise HTTPException(404, 'no such order')
    if o['state'] not in frm:
        raise HTTPException(409, f"order is {o['state']}")
    c.execute('update orders set state = %(to)s, updated_at = now()' + ''.join(f', {k} = %({k})s' for k in sets)
              + ' where id = %(id)s', {'to': to, 'id': oid, **sets})
    c.execute('insert into order_events (order_id, actor, from_state, to_state, note) values (%s,%s,%s,%s,%s)',
              (oid, actor, o['state'], to, note))
    return o


def may_act_for(c, user, receiver_id, switch='true') -> bool:
    """The receiver themself, or a linked guardian (switch: 'can_order' / 'can_see', set by the senior)."""
    return user == str(receiver_id) or bool(c.execute(
        f'select 1 from guardian_links where senior_id = %s and guardian_id = %s and {switch}', (receiver_id, user)).fetchone())


# ---------- profile and catalogue ----------
class Me(BaseModel):
    name: str = Field('', max_length=80)
    role: str = Field(pattern='^(receiver|helper|guardian)$')
    district: str = 'altstadt'
    lang: str = Field('de', pattern='^(de|en)$')
    street: str | None = Field(None, max_length=120)


@app.post('/me')
def save_me(m: Me, user=Depends(uid), c=Depends(db)):
    if m.district not in AREAS:
        raise HTTPException(422, 'unknown district')
    c.execute('''insert into profiles (id, name, role, district, lang) values (%s,%s,%s,%s,%s)
                 on conflict (id) do update set name = coalesce(nullif(excluded.name, ''), profiles.name), role = excluded.role,
                 district = excluded.district, lang = excluded.lang''', (user, m.name, m.role, m.district, m.lang))
    if m.street:
        c.execute('''insert into addresses (user_id, street) values (%s, pgp_sym_encrypt(%s, %s))
                     on conflict (user_id) do update set street = excluded.street''', (user, m.street, E('ADDRESS_KEY')))
    return get_me(user, c)


@app.get('/me')
def get_me(user=Depends(uid), c=Depends(db)):
    p = profile(c, user)
    bal = c.execute('select coalesce(sum(credits),0) as b from credit_ledger where helper_id = %s', (user,)).fetchone()['b']
    keep = ('id', 'name', 'role', 'district', 'lang', 'verified', 'honesty_score')
    return {**{k: p[k] for k in keep}, 'credits': bal}


@app.get('/items')
def items(c=Depends(db)):
    return c.execute('select data, en from items order by cat, name').fetchall()


# ---------- orders ----------
class Line(BaseModel):
    id: str | None = Field(None, max_length=40)       # catalogue id, or None for a free-text item
    name: str = Field(max_length=60)
    qty: float = Field(gt=0, le=20000)


class NewOrder(BaseModel):
    items: list[Line] = Field(min_length=1, max_length=30)
    budget_cents: int = Field(ge=500, le=30000)       # most the groceries may cost; held on the card
    slot: dict | None = None
    note: str = Field('', max_length=500)
    substitutes: bool = True
    for_senior: str | None = None                     # set when a guardian orders on someone's behalf


@app.post('/orders')
def create_order(o: NewOrder, user=Depends(uid), c=Depends(db)):
    limit(user, 'orders', 10)
    me = profile(c, user, 'receiver', 'guardian')
    receiver = o.for_senior or user
    # receivers order for themselves; guardians only for a senior linked to them
    if (me['role'] == 'receiver') != (o.for_senior is None) or (o.for_senior and not may_act_for(c, user, receiver, 'can_order')):
        raise HTTPException(403, 'not allowed to order for this person')
    known = {r['id']: r['data'] for r in c.execute('select id, data from items').fetchall()}
    for l in o.items:
        if l.id is not None and (l.id not in known or l.qty > known[l.id]['max']):
            raise HTTPException(422, f'bad item {l.id}')
    district = profile(c, receiver)['district']
    credits = rules.credits_for(len(o.items))
    oid = c.execute('''insert into orders (receiver_id, created_by, district, slot, note, substitutes, budget_cents, credits)
                       values (%s,%s,%s,%s,%s,%s,%s,%s) returning id''',
                    (receiver, user, district, json.dumps(o.slot), o.note, o.substitutes, o.budget_cents, credits)).fetchone()['id']
    for l in o.items:
        c.execute('insert into order_items (order_id, item_id, name, qty) values (%s,%s,%s,%s)', (oid, l.id, l.name, l.qty))
    c.execute("insert into order_events (order_id, actor, to_state) values (%s,%s,'draft')", (oid, user))
    hold = rules.charge_cents(o.budget_cents, credits)
    pi = stripe.PaymentIntent.create(amount=hold, currency='eur', capture_method='manual', payment_method_types=['card'],
                                     transfer_group=str(oid), metadata={'order_id': str(oid)}, idempotency_key=f'hold-{oid}')
    c.execute('insert into payments (order_id, intent_id) values (%s,%s)', (oid, pi.id))
    # the order stays 'draft' until Stripe confirms the hold (webhook), only then helpers or the guardian see it
    return {'id': str(oid), 'client_secret': pi.client_secret, 'hold_cents': hold}


@app.get('/orders/mine')
def my_orders(user=Depends(uid), c=Depends(db)):
    return c.execute('''select o.id, o.state, o.district, o.slot, o.credits, o.budget_cents, o.receipt_cents, o.created_at,
                          o.receiver_id, r.name as receiver_name, o.helper_id, h.name as helper_name,
                          (select json_agg(json_build_object('id', item_id, 'name', name, 'qty', qty)) from order_items where order_id = o.id) as items
                        from orders o join profiles r on r.id = o.receiver_id left join profiles h on h.id = o.helper_id
                        where o.state <> 'draft' and (o.receiver_id = %(u)s or o.created_by = %(u)s or o.helper_id = %(u)s
                          or exists (select 1 from guardian_links where senior_id = o.receiver_id and guardian_id = %(u)s and can_see))
                        order by o.created_at desc limit 30''', {'u': user}).fetchall()


@app.post('/orders/{oid}/release')
def release(oid: str, user=Depends(uid), c=Depends(db)):
    """The helper gives an accepted order back; it becomes open for others again."""
    o = c.execute('select helper_id from orders where id = %s', (oid,)).fetchone()
    if not o or str(o['helper_id']) != user:
        raise HTTPException(404, 'no such order')
    move(c, oid, 'open', user, ('accepted', 'shopping'), note='given back', helper_id=None)
    return {'ok': True}


class Decision(BaseModel):
    approve: bool


@app.post('/orders/{oid}/approve')
def approve(oid: str, d: Decision, user=Depends(uid), c=Depends(db)):
    profile(c, user, 'guardian')
    o = c.execute('select receiver_id from orders where id = %s', (oid,)).fetchone()
    if not o or not may_act_for(c, user, o['receiver_id']) or str(o['receiver_id']) == user:
        raise HTTPException(404, 'no such order')
    move(c, oid, 'open' if d.approve else 'cancelled', user, ('waiting_guardian',))
    if not d.approve:
        release_hold(c, oid)
    return {'ok': True}


@app.get('/orders/open')
def open_orders(user=Depends(uid), c=Depends(db)):
    me = profile(c, user, 'helper')
    return c.execute(f'''select id, district, slot, credits, created_at,
                           (select json_agg(json_build_object('name', name, 'qty', qty)) from order_items where order_id = o.id) as items
                         from orders o where state = 'open'
                           and (district = %s or created_at < now() - interval '{rules.WIDEN_AFTER_MIN} minutes')
                         order by created_at limit 50''', (me['district'],)).fetchall()


@app.post('/orders/{oid}/accept')
def accept(oid: str, user=Depends(uid), c=Depends(db)):
    me = profile(c, user, 'helper')
    if not me['verified']:
        raise HTTPException(403, 'helper not verified yet')
    o = move(c, oid, 'accepted', user, ('open',), helper_id=user)  # row lock: two helpers cannot both win
    a = c.execute('select pgp_sym_decrypt(street, %s) as street from addresses where user_id = %s',
                  (E('ADDRESS_KEY'), o['receiver_id'])).fetchone()
    return {'ok': True, 'street': a and a['street'], 'district': o['district']}


@app.post('/orders/{oid}/receipt')
def receipt(oid: str, total_cents: int = Form(gt=0, le=30000), photo: UploadFile = File(...),
            user=Depends(uid), c=Depends(db)):
    o = c.execute('select helper_id, budget_cents from orders where id = %s', (oid,)).fetchone()
    if not o or str(o['helper_id']) != user:
        raise HTTPException(404, 'no such order')
    if total_cents > o['budget_cents']:
        raise HTTPException(409, 'receipt is above the budget the senior approved')
    body = photo.file.read(10_000_001)
    if len(body) > 10_000_000 or photo.content_type not in ('image/jpeg', 'image/png', 'image/webp'):
        raise HTTPException(422, 'photo must be a JPEG, PNG or WebP under 10 MB')
    path = f'{oid}.{photo.content_type.split("/")[1]}'
    r = httpx.post(f"{E('SUPABASE_URL')}/storage/v1/object/receipts/{path}", content=body,
                   headers={'Authorization': f"Bearer {E('SUPABASE_SECRET_KEY')}", 'apikey': E('SUPABASE_SECRET_KEY', ''),
                            'Content-Type': photo.content_type, 'x-upsert': 'true'})
    r.raise_for_status()
    move(c, oid, 'receipt_uploaded', user, ('accepted', 'shopping'), receipt_cents=total_cents, receipt_path=path)
    return {'ok': True}


def rate_helper(c, o, ok: bool, reasons: list[str]):
    h = profile(c, o['helper_id'])
    prev = c.execute('select ok from honesty_events where helper_id = %s order by at desc limit 1', (o['helper_id'],)).fetchone()
    score, streak, _ = rules.rate(h['honesty_score'], h['honesty_streak'], ok, reasons, bool(prev and not prev['ok']))
    c.execute('update profiles set honesty_score = %s, honesty_streak = %s where id = %s', (score, streak, o['helper_id']))
    c.execute('insert into honesty_events (helper_id, order_id, ok, reasons, delta, score_after) values (%s,%s,%s,%s,%s,%s)',
              (o['helper_id'], o['id'], ok, reasons, score - h['honesty_score'], score))
    return score


@app.post('/orders/{oid}/confirm')
def confirm(oid: str, user=Depends(uid), c=Depends(db)):
    o = c.execute('select * from orders where id = %s', (oid,)).fetchone()
    if not o or not may_act_for(c, user, o['receiver_id']):
        raise HTTPException(404, 'no such order')
    move(c, oid, 'confirmed', user, ('receipt_uploaded', 'delivered'))
    pay = c.execute('select intent_id from payments where order_id = %s', (oid,)).fetchone()
    helper = profile(c, o['helper_id'])
    amount = rules.charge_cents(o['receipt_cents'], o['credits'])
    # idempotency keys: a retry after a crash never captures or transfers twice
    pi = stripe.PaymentIntent.capture(pay['intent_id'], amount_to_capture=amount, idempotency_key=f'capture-{oid}')
    # the helper paid the shop with their own money: refund the receipt now; the payout goes into their credits
    tr = stripe.Transfer.create(amount=o['receipt_cents'], currency='eur', destination=helper['stripe_account'],
                                transfer_group=str(oid), source_transaction=pi.latest_charge, idempotency_key=f'receipt-{oid}')
    c.execute('update payments set captured_cents = %s, transfer_id = %s where order_id = %s', (amount, tr.id, oid))
    c.execute("insert into credit_ledger (helper_id, order_id, credits, kind) values (%s,%s,%s,'earned')",
              (o['helper_id'], oid, o['credits']))
    week = c.execute('''select count(*) as n from orders where helper_id = %s and state = 'paid'
                        and updated_at >= date_trunc('week', now())''', (o['helper_id'],)).fetchone()['n'] + 1
    if week == rules.WEEK_GOAL:
        c.execute("insert into credit_ledger (helper_id, credits, kind) values (%s,%s,'bonus')", (o['helper_id'], rules.WEEK_BONUS))
    score = rate_helper(c, o, True, [])
    move(c, oid, 'paid', None, ('confirmed',), note=f'captured {amount} cents')
    return {'ok': True, 'charged_cents': amount, 'helper_score': score}


class Problem(BaseModel):
    reasons: list[str] = Field(min_length=1, max_length=6)


@app.post('/orders/{oid}/problem')
def problem(oid: str, p: Problem, user=Depends(uid), c=Depends(db)):
    if any(r not in rules.PROBLEM_POINTS for r in p.reasons):
        raise HTTPException(422, 'unknown reason')
    o = c.execute('select * from orders where id = %s', (oid,)).fetchone()
    if not o or not may_act_for(c, user, o['receiver_id']) or not o['helper_id']:
        raise HTTPException(404, 'no such order')
    move(c, oid, 'disputed', user, ('accepted', 'shopping', 'receipt_uploaded', 'delivered'), note=','.join(p.reasons))
    score = rate_helper(c, o, False, sorted(set(p.reasons)))
    if 'noshow' in p.reasons and not o['receipt_cents']:
        release_hold(c, oid)   # nothing was bought: give the senior's money back at once
    # shortcut: other disputes stay held and Goodwill settles them by hand in the Stripe dashboard; automate once the rules are agreed
    return {'ok': True, 'helper_score': score, 'review': score < rules.REVIEW_BELOW}


def release_hold(c, oid):
    pay = c.execute('select intent_id from payments where order_id = %s', (oid,)).fetchone()
    if pay:
        stripe.PaymentIntent.cancel(pay['intent_id'], idempotency_key=f'release-{oid}')


# ---------- helpers: Stripe onboarding and credit payout ----------
@app.post('/helpers/onboard')
def onboard(user=Depends(uid), c=Depends(db)):
    me = profile(c, user, 'helper')
    acct = me['stripe_account']
    if not acct:
        acct = stripe.Account.create(type='express', country='DE', capabilities={'transfers': {'requested': True}},
                                     metadata={'user': user}, idempotency_key=f'acct-{user}').id
        c.execute('update profiles set stripe_account = %s where id = %s', (acct, user))
    app_url = E('APP_URL', 'http://localhost:5173')
    link = stripe.AccountLink.create(account=acct, type='account_onboarding', refresh_url=app_url, return_url=app_url)
    return {'url': link.url}


@app.post('/credits/payout')
def payout(user=Depends(uid), c=Depends(db)):
    me = profile(c, user, 'helper')
    c.execute('select pg_advisory_xact_lock(hashtext(%s))', (user,))  # one payout at a time per helper
    last = c.execute('select coalesce(sum(credits),0) as b, max(id) as n from credit_ledger where helper_id = %s', (user,)).fetchone()
    if not me['verified'] or last['b'] < rules.PAYOUT_MIN_CREDITS:
        raise HTTPException(409, f'payout possible from {rules.PAYOUT_MIN_CREDITS} credits for verified helpers')
    tr = stripe.Transfer.create(amount=last['b'] * rules.CENTS_PER_CREDIT, currency='eur', destination=me['stripe_account'],
                                idempotency_key=f"payout-{user}-{last['n']}")
    c.execute("insert into credit_ledger (helper_id, credits, kind, transfer_id) values (%s,%s,'payout',%s)", (user, -last['b'], tr.id))
    return {'ok': True, 'paid_cents': last['b'] * rules.CENTS_PER_CREDIT}


@app.get('/credits')
def credit_history(user=Depends(uid), c=Depends(db)):
    profile(c, user, 'helper')
    return c.execute('''select l.credits, l.kind, l.at, r.name as receiver_name from credit_ledger l
                        left join orders o on o.id = l.order_id left join profiles r on r.id = o.receiver_id
                        where l.helper_id = %s order by l.id desc limit 100''', (user,)).fetchall()


# ---------- trusted person (guardian links), set up by the senior ----------
class Link(BaseModel):
    phone: str = Field(max_length=20)
    needs_approval: bool = False
    can_see: bool = True
    can_order: bool = True


@app.post('/guardian-links')
def link_guardian(l: Link, user=Depends(uid), c=Depends(db)):
    profile(c, user, 'receiver')
    digits = ''.join(ch for ch in l.phone if ch.isdigit())
    digits = '49' + digits.lstrip('0') if l.phone.strip().startswith('0') else digits   # 0151... -> 49151...
    g = c.execute('''select p.id, p.name from auth.users u join profiles p on p.id = u.id
                     where u.phone = %s and p.role = 'guardian' ''', (digits,)).fetchone()
    if not g:
        raise HTTPException(404, 'no guardian account with this number yet')
    c.execute('''insert into guardian_links (senior_id, guardian_id, needs_approval, can_see, can_order) values (%s,%s,%s,%s,%s)
                 on conflict (senior_id, guardian_id) do update set needs_approval = excluded.needs_approval,
                 can_see = excluded.can_see, can_order = excluded.can_order''',
              (user, g['id'], l.needs_approval, l.can_see, l.can_order))
    return {'ok': True, 'guardian_id': str(g['id']), 'name': g['name']}


class Unlink(BaseModel):
    guardian_id: str


@app.post('/guardian-links/remove')
def unlink_guardian(u: Unlink, user=Depends(uid), c=Depends(db)):
    c.execute('delete from guardian_links where senior_id = %s and guardian_id = %s', (user, u.guardian_id))
    return {'ok': True}


@app.get('/guardian')
def guardian_links(user=Depends(uid), c=Depends(db)):
    """Both directions: the seniors I look after, and the trusted people who look after me (with phone, for calling)."""
    return c.execute('''select l.senior_id, s.name as senior_name, s.district, us.phone as senior_phone,
                          l.guardian_id, g.name as guardian_name, ug.phone as guardian_phone,
                          l.spending_limit_cents, l.needs_approval, l.can_see, l.can_order
                        from guardian_links l join profiles s on s.id = l.senior_id join profiles g on g.id = l.guardian_id
                        left join auth.users us on us.id = l.senior_id left join auth.users ug on ug.id = l.guardian_id
                        where l.senior_id = %(u)s or l.guardian_id = %(u)s''', {'u': user}).fetchall()


class Limit(BaseModel):
    senior_id: str
    limit_cents: int = Field(ge=0, le=30000)


@app.post('/guardian/limit')
def set_limit(l: Limit, user=Depends(uid), c=Depends(db)):
    profile(c, user, 'guardian')
    done = c.execute('update guardian_links set spending_limit_cents = %s where senior_id = %s and guardian_id = %s',
                     (l.limit_cents, l.senior_id, user)).rowcount
    if not done:
        raise HTTPException(404, 'not linked')
    return {'ok': True}


# ---------- chat per order, translated between German and English ----------
def in_order(c, oid, user):
    o = c.execute('select receiver_id, helper_id from orders where id = %s', (oid,)).fetchone()
    if not o or not (str(o['helper_id']) == user or may_act_for(c, user, o['receiver_id'], 'can_see')):
        raise HTTPException(404, 'no such order')


@app.get('/orders/{oid}/messages')
def messages(oid: str, user=Depends(uid), c=Depends(db)):
    in_order(c, oid, user)
    return c.execute('''select m.id, m.sender_id = %s as mine, p.name as sender_name, p.lang as sender_lang,
                          m.body, m.body_translated, m.at from messages m join profiles p on p.id = m.sender_id
                        where m.order_id = %s order by m.id''', (user, oid)).fetchall()


class Msg(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


@app.post('/orders/{oid}/messages')
def send_message(oid: str, m: Msg, user=Depends(uid), c=Depends(db)):
    limit(user, 'chat', 30)
    in_order(c, oid, user)
    to = 'Englische' if profile(c, user)['lang'] == 'de' else 'Deutsche'
    try:
        out = mistral('chat/completions', json={'model': LLM_MODEL, 'temperature': 0, 'messages': [
            {'role': 'system', 'content': f'Übersetze die Nachricht ins {to}. Antworte nur mit der Übersetzung.'},
            {'role': 'user', 'content': m.text}]})
        translated = out['choices'][0]['message']['content'].strip()[:1000]
    except Exception:
        translated = None   # the message still goes through, untranslated
    c.execute('insert into messages (order_id, sender_id, body, body_translated) values (%s,%s,%s,%s)', (oid, user, m.text, translated))
    return messages(oid, user, c)


# ---------- Stripe webhook ----------
@app.post('/stripe/webhook')
async def webhook(request: Request, stripe_signature: str = Header(''), c=Depends(db)):
    try:
        ev = stripe.Webhook.construct_event(await request.body(), stripe_signature, E('STRIPE_WEBHOOK_SECRET'))
    except Exception:
        raise HTTPException(400, 'bad signature')
    obj = ev['data']['object']
    if ev['type'] == 'payment_intent.amount_capturable_updated':      # the hold is in place
        oid = obj['metadata']['order_id']
        c.execute('update payments set held_cents = %s where intent_id = %s', (obj['amount_capturable'], obj['id']))
        o = c.execute('select * from orders where id = %s', (oid,)).fetchone()
        if o and o['state'] == 'draft':
            ask = o['created_by'] == o['receiver_id'] and c.execute(
                '''select 1 from guardian_links where senior_id = %s and needs_approval
                   and (spending_limit_cents = 0 or %s >= spending_limit_cents)''', (o['receiver_id'], o['budget_cents'])).fetchone()
            move(c, oid, 'waiting_guardian' if ask else 'open', None, ('draft',), note='hold placed')
    elif ev['type'] == 'payment_intent.canceled':                     # released, or the 7-day hold ran out
        live = ('draft', 'waiting_guardian', 'open', 'accepted', 'shopping', 'receipt_uploaded', 'delivered')
        o = c.execute('select state from orders where id = %s', (obj['metadata'].get('order_id'),)).fetchone()
        if o and o['state'] in live:
            move(c, obj['metadata']['order_id'], 'expired', None, live, note='card hold ended')
    elif ev['type'] == 'account.updated':                             # helper finished Stripe onboarding
        ready = bool(obj.get('payouts_enabled')) and (obj.get('capabilities') or {}).get('transfers') == 'active'
        c.execute('update profiles set stripe_ready = %s where stripe_account = %s', (ready, obj['id']))
    return {'ok': True}


# ---------- voice: Voxtral transcribes, a language model maps the words to catalogue items ----------
PROMPT = '''Du bekommst die Abschrift einer gesprochenen Einkaufsbestellung einer älteren Person und den Katalog.
Ordne jedes genannte Produkt genau einem Katalogeintrag zu (auch Umgangssprache, Dialekt, Markennamen, Versprecher).
Mengen: kind=mass in Gramm, kind=vol in Litern, kind=count in Stück/Packungen. Keine Menge genannt -> qty null.
Was du keinem Eintrag sicher zuordnen kannst, kommt wörtlich in "unclear". Erfinde nichts.
Antworte nur mit JSON: {"items":[{"id":"<katalog-id>","qty":<zahl oder null>}],"unclear":["..."]}'''


def mistral(path: str, **kw):
    r = httpx.post(f'{MISTRAL}/{path}', headers={'Authorization': f"Bearer {E('MISTRAL_API_KEY')}"}, timeout=60, **kw)
    r.raise_for_status()
    return r.json()


@app.post('/voice/parse')
def voice(audio: UploadFile = File(...), user=Depends(uid), c=Depends(db)):
    limit(user, 'voice', 10)
    profile(c, user, 'receiver', 'guardian')
    sound = audio.file.read(10_000_001)    # read into memory only, never stored: gone when the request ends
    if not sound or len(sound) > 10_000_000:
        raise HTTPException(422, 'recording missing or longer than a few minutes')
    cat = {r['id']: r['data'] for r in c.execute('select id, data from items').fetchall()}
    # context_bias primes Voxtral with our product words, so "Brötchen" or "Halsbonbons" are not misheard
    text = mistral('audio/transcriptions', files={'file': (audio.filename or 'rec.webm', sound, audio.content_type)},
                   data={'model': STT_MODEL, 'language': 'de', 'context_bias': [d['name'] for d in cat.values()]})['text'].strip()
    if not text:
        return {'transcript': '', 'items': [], 'unclear': []}
    listing = '\n'.join(f"{i}: {d['name']} ({', '.join(d['syn'])}; kind={d['kind']}, max={d['max']})" for i, d in cat.items())
    out = mistral('chat/completions', json={'model': LLM_MODEL, 'temperature': 0, 'response_format': {'type': 'json_object'},
                  'messages': [{'role': 'system', 'content': PROMPT}, {'role': 'user', 'content': f'Katalog:\n{listing}\n\nAbschrift: {text}'}]})
    return {'transcript': text, **check_items(out['choices'][0]['message']['content'], cat)}


def check_items(raw: str, cat: dict) -> dict:
    """Never trust the model: only known ids, sane amounts, deduplicated."""
    try:
        data = json.loads(raw)
    except ValueError:
        data = {}
    items, seen = [], set()
    for x in data.get('items') or []:
        i, q = x.get('id') if isinstance(x, dict) else None, x.get('qty') if isinstance(x, dict) else None
        if i not in cat or i in seen:
            continue
        d = cat[i]
        ok = isinstance(q, (int, float)) and not isinstance(q, bool) and 0 < q <= d['max'] and not (d['kind'] == 'mass' and q < 10)
        items.append({'id': i, 'qty': q if ok else None})   # a doubtful amount becomes a follow-up question
        seen.add(i)
    unclear = [str(u)[:60] for u in (data.get('unclear') or []) if str(u).strip()][:10]
    return {'items': items, 'unclear': unclear}
