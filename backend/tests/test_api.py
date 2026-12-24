"""End-to-end tests against a real Postgres (schema.sql + RLS). Stripe, Mistral and Supabase Storage are faked.
Start a database first:  docker run -d --name goodwill-testdb -e POSTGRES_PASSWORD=test -p 54329:5432 postgis/postgis:16-3.4
Then:  .venv/Scripts/python -m pytest -q"""
import hashlib, hmac, json, os, pathlib, time, types, uuid

import jwt, psycopg, pytest
from cryptography.hazmat.primitives.asymmetric import ec

ADMIN = os.environ.get('TEST_ADMIN_URL', 'postgresql://postgres:test@localhost:54329/postgres')
URL = ADMIN.rsplit('/', 1)[0] + '/goodwill_test'
HERE = pathlib.Path(__file__).parent
os.environ.update(DATABASE_URL=URL, ADDRESS_KEY='test-key', STRIPE_WEBHOOK_SECRET='whsec_test', APP_URL='http://localhost:5173')

import main, rules  # noqa: E402  (after env is set)
from fastapi.testclient import TestClient  # noqa: E402

KEY = ec.generate_private_key(ec.SECP256R1())
RECV, HELP, HELP2, GUARD = (str(uuid.uuid4()) for _ in range(4))


@pytest.fixture(scope='module')
def setup():
    with psycopg.connect(ADMIN, autocommit=True) as a:
        a.execute('drop database if exists goodwill_test with (force)')
        a.execute('create database goodwill_test')
    with psycopg.connect(URL, autocommit=True) as c:
        for f in (HERE / 'stub_supabase.sql', HERE.parent / 'schema.sql', HERE.parent / 'seed_items.sql'):
            c.execute(f.read_text(encoding='utf-8'))
        c.execute('grant usage on schema public to anon, authenticated; grant select on all tables in schema public to anon, authenticated')
        for n, u in enumerate((RECV, HELP, HELP2, GUARD)):
            c.execute('insert into auth.users values (%s, %s)', (u, f'4915100000{n}'))


@pytest.fixture
def api(setup, monkeypatch):
    calls = []
    def rec(name, **ret):
        def f(*a, **kw):
            calls.append((name, a, kw))
            return types.SimpleNamespace(**ret)
        return f
    monkeypatch.setattr(main, 'signing_key', lambda t: KEY.public_key())
    def hold(**kw):
        calls.append(('hold', (), kw))
        return types.SimpleNamespace(id=f'pi_{uuid.uuid4().hex}', client_secret='secret')
    monkeypatch.setattr(main.stripe.PaymentIntent, 'create', hold)
    monkeypatch.setattr(main.stripe.PaymentIntent, 'capture', rec('capture', latest_charge='ch_1'))
    monkeypatch.setattr(main.stripe.PaymentIntent, 'cancel', rec('release'))
    monkeypatch.setattr(main.stripe.Transfer, 'create', rec('transfer', id='tr_1'))
    monkeypatch.setattr(main.httpx, 'post', rec('storage', raise_for_status=lambda: None))
    t = TestClient(main.app)
    t.calls = calls
    return t


def auth(user):
    tok = jwt.encode({'sub': user, 'aud': 'authenticated', 'exp': time.time() + 600}, KEY, algorithm='ES256')
    return {'Authorization': f'Bearer {tok}'}


def hook(t, typ, obj):
    body = json.dumps({'type': typ, 'data': {'object': obj}})
    ts = str(int(time.time()))
    sig = hmac.new(b'whsec_test', f'{ts}.{body}'.encode(), hashlib.sha256).hexdigest()
    return t.post('/stripe/webhook', content=body, headers={'stripe-signature': f't={ts},v1={sig}'})


def sql(q, *a):
    with psycopg.connect(URL, autocommit=True) as c:
        r = c.execute(q, a)
        return r.fetchall() if r.description else None


def new_order(t, user=RECV, budget=4000, **kw):
    body = {'items': [{'id': 'milch', 'name': 'Milch', 'qty': 2}, {'id': 'brot', 'name': 'Brot', 'qty': 1},
                      {'id': None, 'name': 'Blumen', 'qty': 1}], 'budget_cents': budget, **kw}
    r = t.post('/orders', json=body, headers=auth(user))
    assert r.status_code == 200, r.text
    return r.json()['id']


def hold_placed(t, oid):
    assert hook(t, 'payment_intent.amount_capturable_updated',
                {'id': 'pi_1', 'amount_capturable': 1, 'metadata': {'order_id': oid}}).status_code == 200


def test_login_required(api):
    assert api.get('/me').status_code == 401
    bad = jwt.encode({'sub': RECV, 'aud': 'authenticated'}, ec.generate_private_key(ec.SECP256R1()), algorithm='ES256')
    assert api.get('/me', headers={'Authorization': f'Bearer {bad}'}).status_code == 401


def test_profiles_and_items(api):
    for u, role, d in ((RECV, 'receiver', 'altstadt'), (HELP, 'helper', 'altstadt'), (HELP2, 'helper', 'buckau'), (GUARD, 'guardian', 'altstadt')):
        r = api.post('/me', json={'name': role, 'role': role, 'district': d, 'street': 'Otto-von-Guericke-Straße 1' if u == RECV else None}, headers=auth(u))
        assert r.status_code == 200, r.text
    assert api.post('/me', json={'role': 'admin'}, headers=auth(RECV)).status_code == 422
    assert sql('select street::text like %s from addresses', '%Guericke%') == [(False,)]   # stored encrypted
    assert len(api.get('/items').json()) == 34
    sql('update profiles set background_checked = true, stripe_ready = true, stripe_account = %s where id = %s', 'acct_1', HELP)


def test_full_order_flow(api):
    oid = new_order(api)
    hold = api.calls[0][2]
    assert hold['capture_method'] == 'manual' and hold['amount'] == rules.charge_cents(4000, rules.credits_for(3)) == 4000 + 400 + 320
    assert api.get('/orders/open', headers=auth(HELP)).json() == []          # not visible before the hold is in place
    hold_placed(api, oid)
    seen = api.get('/orders/open', headers=auth(HELP)).json()
    assert [o['id'] for o in seen] == [oid] and 'street' not in json.dumps(seen)
    assert api.get('/orders/open', headers=auth(HELP2)).json() == []         # other district, younger than 30 min
    assert api.post(f'/orders/{oid}/accept', headers=auth(HELP2)).status_code == 403   # not verified
    r = api.post(f'/orders/{oid}/accept', headers=auth(HELP))
    assert r.json()['street'] == 'Otto-von-Guericke-Straße 1'
    assert api.post(f'/orders/{oid}/accept', headers=auth(HELP)).status_code == 409    # already taken
    photo = {'photo': ('r.jpg', b'\xff\xd8jpeg', 'image/jpeg')}
    assert api.post(f'/orders/{oid}/receipt', data={'total_cents': 4500}, files=photo, headers=auth(HELP)).status_code == 409  # over budget
    assert api.post(f'/orders/{oid}/receipt', data={'total_cents': 3150}, files=photo, headers=auth(HELP2)).status_code == 404
    assert api.post(f'/orders/{oid}/receipt', data={'total_cents': 3150}, files=photo, headers=auth(HELP)).status_code == 200
    assert api.post(f'/orders/{oid}/confirm', headers=auth(HELP2)).status_code == 404
    r = api.post(f'/orders/{oid}/confirm', headers=auth(RECV)).json()
    assert r['charged_cents'] == 3150 + 400 + 252 and r['helper_score'] == 56   # 50 + round(50 * .12)
    cap = [c for c in api.calls if c[0] == 'capture'][0][2]
    tr = [c for c in api.calls if c[0] == 'transfer'][0][2]
    assert cap['amount_to_capture'] == 3802 and tr['amount'] == 3150 and tr['destination'] == 'acct_1'
    assert sql('select state from orders where id = %s', oid) == [('paid',)]
    assert sql('select credits, kind from credit_ledger') == [(40, 'earned')]
    assert [s for (s,) in sql('select to_state from order_events where order_id = %s order by id', oid)] == \
        ['draft', 'open', 'accepted', 'receipt_uploaded', 'confirmed', 'paid']


def test_rls_keeps_orders_private(setup):
    def visible(user):
        with psycopg.connect(URL) as c:
            c.execute('set role authenticated')
            c.execute("select set_config('request.jwt.claim.sub', %s, true)", (user,))
            return c.execute('select count(*) from orders').fetchone()[0], c.execute('select count(*) from addresses').fetchone()[0]
    assert visible(RECV) == (1, 1)
    assert visible(HELP2) == (0, 0)           # a stranger helper sees nothing
    assert visible(HELP) == (1, 0)            # the accepted helper sees the order, but never the address table


def test_ledger_is_append_only(setup):
    with pytest.raises(psycopg.errors.RaiseException):
        sql('update credit_ledger set credits = 999')


def test_guardian_rules(api):
    assert api.post('/orders', json={'items': [{'id': 'milch', 'name': 'Milch', 'qty': 1}], 'budget_cents': 1000, 'for_senior': HELP},
                    headers=auth(RECV)).status_code == 403             # a receiver cannot order for someone else
    assert api.post('/orders', json={'items': [{'id': 'milch', 'name': 'Milch', 'qty': 1}], 'budget_cents': 1000, 'for_senior': RECV},
                    headers=auth(GUARD)).status_code == 403            # guardian not linked yet
    sql('insert into guardian_links (senior_id, guardian_id, spending_limit_cents) values (%s,%s,2000)', RECV, GUARD)
    small, big = new_order(api, budget=1500), new_order(api, budget=5000)
    hold_placed(api, small); hold_placed(api, big)
    assert sql('select state from orders where id = %s', small) == [('open',)]          # under the limit
    assert sql('select state from orders where id = %s', big) == [('waiting_guardian',)]
    assert api.post(f'/orders/{big}/approve', json={'approve': True}, headers=auth(RECV)).status_code == 403
    assert api.post(f'/orders/{big}/approve', json={'approve': True}, headers=auth(GUARD)).status_code == 200
    assert sql('select state from orders where id = %s', big) == [('open',)]
    mine = new_order(api, user=GUARD, budget=5000, for_senior=RECV)                     # ordered by the guardian: no approval
    hold_placed(api, mine)
    assert sql('select state from orders where id = %s', mine) == [('open',)]


def test_problem_lowers_score_and_releases_hold(api):
    oid = sql("select id from orders where state = 'open' order by created_at limit 1")[0][0]
    api.post(f'/orders/{oid}/accept', headers=auth(HELP))
    assert api.post(f'/orders/{oid}/problem', json={'reasons': ['hacked']}, headers=auth(RECV)).status_code == 422
    r = api.post(f'/orders/{oid}/problem', json={'reasons': ['noshow']}, headers=auth(RECV)).json()
    assert r['helper_score'] == 56 - 12
    assert any(c[0] == 'release' for c in api.calls)
    assert sql('select state from orders where id = %s', oid) == [('disputed',)]


def test_webhook_needs_valid_signature(api):
    r = api.post('/stripe/webhook', content='{}', headers={'stripe-signature': 't=1,v1=00'})
    assert r.status_code == 400
    hook(api, 'account.updated', {'id': 'acct_2', 'payouts_enabled': True, 'capabilities': {'transfers': 'active'}})


def test_payout_needs_100_credits(api):
    assert api.post('/credits/payout', headers=auth(HELP)).status_code == 409    # 40 credits so far
    sql("insert into credit_ledger (helper_id, credits, kind) values (%s, 70, 'bonus')", HELP)
    r = api.post('/credits/payout', headers=auth(HELP)).json()
    assert r['paid_cents'] == 1100 and sql('select sum(credits) from credit_ledger') == [(0,)]


def test_voice_maps_speech_to_items(api, monkeypatch):
    seen = {}
    def fake(path, **kw):
        seen[path] = kw
        if path == 'audio/transcriptions':
            return {'text': 'Zwei Liter Milch und so Halsbonbons'}
        return {'choices': [{'message': {'content': json.dumps(
            {'items': [{'id': 'milch', 'qty': 2}, {'id': 'halsbonbons', 'qty': None}, {'id': 'kuchen', 'qty': 1}], 'unclear': ['so']})}}]}
    monkeypatch.setattr(main, 'mistral', fake)
    r = api.post('/voice/parse', files={'audio': ('a.webm', b'audio', 'audio/webm')}, headers=auth(RECV)).json()
    assert r == {'transcript': 'Zwei Liter Milch und so Halsbonbons',
                 'items': [{'id': 'milch', 'qty': 2}, {'id': 'halsbonbons', 'qty': None}], 'unclear': ['so']}
    stt = seen['audio/transcriptions']['data']
    assert stt['language'] == 'de' and 'Halsbonbons' in stt['context_bias']
    assert api.post('/voice/parse', files={'audio': ('a.webm', b'x', 'audio/webm')}, headers=auth(HELP)).status_code == 403


def test_helper_gives_order_back_and_sees_credits(api):
    sql("update orders set state = 'expired' where state in ('open','waiting_guardian')")   # clean slate for this test
    sql('delete from guardian_links')                                                       # no approval step here
    oid = new_order(api); hold_placed(api, oid)
    api.post(f'/orders/{oid}/accept', headers=auth(HELP))
    assert api.post(f'/orders/{oid}/release', headers=auth(HELP2)).status_code == 404
    assert api.post(f'/orders/{oid}/release', headers=auth(HELP)).status_code == 200
    assert sql('select state, helper_id from orders where id = %s', oid) == [('open', None)]
    kinds = [r['kind'] for r in api.get('/credits', headers=auth(HELP)).json()]
    assert kinds == ['payout', 'bonus', 'earned']
    assert api.get('/credits', headers=auth(RECV)).status_code == 403


def test_senior_links_trusted_person_by_phone(api):
    sql('delete from guardian_links')
    assert api.post('/guardian-links', json={'phone': '0151 000002'}, headers=auth(RECV)).status_code == 404   # a helper, not a guardian
    r = api.post('/guardian-links', json={'phone': '0151 000003', 'needs_approval': True, 'can_order': False}, headers=auth(RECV))
    assert r.status_code == 200 and r.json()['guardian_id'] == GUARD
    links = api.get('/guardian', headers=auth(GUARD)).json()
    assert links[0]['senior_phone'] == '49151000000' and links[0]['can_order'] is False
    assert api.post('/orders', json={'items': [{'id': 'milch', 'name': 'Milch', 'qty': 1}], 'budget_cents': 1000, 'for_senior': RECV},
                    headers=auth(GUARD)).status_code == 403            # senior switched "may order for me" off
    assert api.post('/guardian/limit', json={'senior_id': RECV, 'limit_cents': 5000}, headers=auth(GUARD)).status_code == 200
    assert sql('select spending_limit_cents from guardian_links') == [(5000,)]
    assert api.post('/guardian/limit', json={'senior_id': HELP, 'limit_cents': 0}, headers=auth(GUARD)).status_code == 404
    api.post('/guardian-links', json={'phone': '+49 151 000003', 'can_see': False}, headers=auth(RECV))
    seen = api.get('/orders/mine', headers=auth(GUARD)).json()          # "may see my orders" off:
    assert len(seen) == 1 and seen[0]['budget_cents'] == 5000             # only the one the guardian placed themself
    assert api.post('/guardian-links/remove', json={'guardian_id': GUARD}, headers=auth(RECV)).json() == {'ok': True}
    assert api.get('/guardian', headers=auth(GUARD)).json() == []


def test_chat_is_translated_and_private(api, monkeypatch):
    monkeypatch.setattr(main, 'mistral', lambda path, **kw: {'choices': [{'message': {'content': 'Please ring the bell.'}}]})
    oid = sql("select id from orders where state = 'open' limit 1")[0][0]
    api.post(f'/orders/{oid}/accept', headers=auth(HELP))
    r = api.post(f'/orders/{oid}/messages', json={'text': 'Bitte klingeln.'}, headers=auth(RECV)).json()
    assert r[0]['body'] == 'Bitte klingeln.' and r[0]['body_translated'] == 'Please ring the bell.' and r[0]['mine']
    seen = api.get(f'/orders/{oid}/messages', headers=auth(HELP)).json()
    assert seen[0]['mine'] is False and seen[0]['sender_lang'] == 'de'
    assert api.get(f'/orders/{oid}/messages', headers=auth(HELP2)).status_code == 404


def test_check_items_never_trusts_the_model():
    cat = {'milch': {'kind': 'vol', 'max': 10}, 'kaese': {'kind': 'mass', 'max': 2000}}
    raw = json.dumps({'items': [{'id': 'milch', 'qty': 99}, {'id': 'kaese', 'qty': 5}, {'id': 'milch', 'qty': 1},
                                {'id': 'gift', 'qty': 1}, 'junk', {'id': 'kaese', 'qty': True}]})
    assert main.check_items(raw, cat) == {'items': [{'id': 'milch', 'qty': None}, {'id': 'kaese', 'qty': None}], 'unclear': []}
    assert main.check_items('not json', cat) == {'items': [], 'unclear': []}


def test_honesty_matches_prototype():
    assert rules.rate(82, 3, True, [], False) == (84, 4, False)
    assert rules.rate(82, 4, True, [], False) == (86, 5, True)           # 5 in a row: +2 bonus
    assert rules.rate(82, 4, False, ['late', 'wrong'], False) == (75, 0, False)
    assert rules.rate(82, 0, False, ['late', 'wrong'], True) == (71, 0, False)    # 7 * 1.5 = 10.5 -> 11, as Math.round
    assert rules.rate(30, 0, False, ['noshow', 'money'], False) == (10, 0, False)  # capped at 20
    assert [rules.credits_for(n) for n in (1, 3, 7, 20)] == [30, 40, 60, 70]
