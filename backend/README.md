# Goodwill backend

Built from `Goodwill_Backend_Setup_Guide.pdf` (16 Nov 2026). FastAPI server + Supabase (database, SMS login,
file storage) + Stripe Connect + Mistral Voxtral. The front end stays in demo mode until `src/core/config.js` is filled in.

| File | What it is |
|---|---|
| `main.py` | All endpoints from the guide, plus `GET/POST /me`, `GET /items`, `GET /orders/mine`, `POST /helpers/onboard`, `POST /credits/payout` |
| `rules.py` | Honesty points, credits, fee: the numbers from `honesty.js` / `roles.js`, now server-side |
| `schema.sql` | Tables, row-level security, read-only policies, append-only credit ledger |
| `seed_items.sql` | The 34 catalogue items (regenerate: `node backend/scripts/export_items.js > backend/seed_items.sql`) |
| `scripts/off_import.py` | Open Food Facts filter for the `products` table |
| `tests/` | 12 end-to-end tests on a real Postgres (Stripe, Mistral, Storage faked) |

## Decisions built in
- **Senior pays** groceries (receipt) + helper payout + 8 % fee on the groceries (decided 19 Nov 2026).
- **Helper payout = credits**: 30 credits for one item, +5 per extra item, max 70 (10 credits = 1 €). On confirm the
  helper gets the receipt total transferred at once (they paid the shop); the payout goes into their credit ledger and
  is cashed out from 100 credits via `POST /credits/payout`. The guide's table transfers payout and receipt together;
  this keeps the prototype's credits screen true. Change in `confirm()` if you prefer an immediate payout.
- **Card hold** = budget (fixed 50 € in the app for now) + payout + 8 %. Receipts above the budget are refused.
- New helpers start at honesty 50 ("Im Aufbau").

## Setup (your accounts and keys, in this order)
1. **Supabase** (Frankfurt): SQL editor → run `schema.sql`, then `seed_items.sql`. Storage → new *private* bucket `receipts`.
   Authentication → Phone on, paste SMS provider keys, keep 1 code/min, add CAPTCHA, add test numbers with fixed codes.
   JWT keys must be the new asymmetric signing keys (the server checks tokens against `/auth/v1/.well-known/jwks.json`).
2. **Stripe** (test mode): Connect on (platform). Webhook endpoint `https://<api>/stripe/webhook` with events
   `payment_intent.amount_capturable_updated`, `payment_intent.canceled`, `account.updated`.
3. **Mistral**: AI Studio API key, billing on.
4. Copy `.env.example` to `.env` and fill it in (secrets only here, never in chat or the front end).
5. Front end: fill `src/core/config.js` (public keys only) and add your API and Supabase hosts to the
   Content-Security-Policy in `index.html` (and `dev/live-server.js` for local work).
6. Run: `python -m venv .venv && .venv/Scripts/pip install -r requirements.txt && .venv/Scripts/uvicorn main:app --reload`
7. Per helper, after the Führungszeugnis check: set `profiles.background_checked = true` in the table editor.
   Guardians: add a row to `guardian_links` (no screen for this yet).

Tests: `docker run -d --name goodwill-testdb -e POSTGRES_PASSWORD=test -p 54329:5432 postgis/postgis:16-3.4`, then `.venv/Scripts/python -m pytest -q`.

## Still open
- The senior's "Meine Anfragen" list still shows demo status texts (payment, confirmation and chat use the real order).
- Disputes other than a no-show before shopping are settled by hand in the Stripe dashboard.
- No live barcode lookup; item photos stay in `assets/images`; chat and helper screens poll (5 s / 30 s) instead of Realtime.
- Full step-by-step for you: `Downloads/Goodwill_Done_and_Your_Steps.pdf`.
- Branch 6 is yours: EU hosting with HTTPS, processing agreements, privacy notice, backups and a restore test, admin 2FA, pen test.
