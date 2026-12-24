-- Goodwill database (Supabase, region Frankfurt). Run once in the Supabase SQL editor.
-- Row-level security is on for every table. The front end only gets SELECT policies;
-- every write goes through the backend server (its direct database connection bypasses RLS).

create extension if not exists postgis;
create extension if not exists pgcrypto;

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null default '' check (length(name) <= 80),
  role text not null default 'receiver' check (role in ('receiver','helper','guardian')),
  district text not null default 'altstadt' check (length(district) <= 40),
  lang text not null default 'de' check (lang in ('de','en')),
  background_checked boolean not null default false,   -- set by Goodwill after the Führungszeugnis check
  stripe_account text,
  stripe_ready boolean not null default false,          -- set by the Stripe webhook
  verified boolean generated always as (background_checked and stripe_ready) stored,
  honesty_score int not null default 50 check (honesty_score between 0 and 100),
  honesty_streak int not null default 0,
  created_at timestamptz not null default now()
);

create table addresses (
  user_id uuid primary key references profiles on delete cascade,
  street bytea not null,                 -- pgp_sym_encrypt(street, ADDRESS_KEY), decrypted only by the server
  location geography(point)              -- for distance matching later
);

create table guardian_links (
  senior_id uuid references profiles on delete cascade,
  guardian_id uuid references profiles on delete cascade,
  spending_limit_cents int not null default 2000 check (spending_limit_cents >= 0),  -- 0 = approve every order
  needs_approval boolean not null default true,
  can_see boolean not null default true,      -- the senior decides (trusted-person switches in the app)
  can_order boolean not null default true,
  primary key (senior_id, guardian_id)
);

create table items (
  id text primary key,
  cat text not null,
  name text not null,
  data jsonb not null,                   -- the German item exactly as in src/core/catalog.js
  en jsonb                               -- English names and synonyms (EN_ITEMS in src/core/i18n.js)
);

create table products (                  -- Open Food Facts matches, see scripts/off_import.py
  barcode text primary key,
  item_id text not null references items,
  name text not null,
  brand text,
  image_url text,
  checked boolean not null default false -- set true after the manual check
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  receiver_id uuid not null references profiles,
  created_by uuid not null references profiles,
  helper_id uuid references profiles,
  state text not null default 'draft' check (state in ('draft','waiting_guardian','open','accepted','shopping',
    'receipt_uploaded','delivered','confirmed','paid','cancelled','expired','disputed')),
  district text not null,
  slot jsonb,
  note text check (length(note) <= 500),
  substitutes boolean not null default true,
  budget_cents int not null check (budget_cents between 500 and 30000),
  credits int not null,
  receipt_cents int,
  receipt_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on orders (state, district);

create table order_items (
  order_id uuid references orders on delete cascade,
  item_id text references items,         -- null for a free-text item
  name text not null,
  qty numeric not null check (qty > 0)
);

create table order_events (              -- audit log: every state change
  id bigserial primary key,
  order_id uuid not null references orders on delete cascade,
  at timestamptz not null default now(),
  actor uuid,
  from_state text,
  to_state text not null,
  note text
);

create table payments (
  order_id uuid primary key references orders on delete cascade,
  intent_id text unique not null,
  held_cents int not null default 0,
  captured_cents int,
  transfer_id text
);

create table honesty_events (
  id bigserial primary key,
  helper_id uuid not null references profiles,
  order_id uuid unique references orders,
  ok boolean not null,
  reasons text[] not null default '{}',
  delta int not null,
  score_after int not null,
  at timestamptz not null default now()
);

create table credit_ledger (             -- never edited, only appended
  id bigserial primary key,
  helper_id uuid not null references profiles,
  order_id uuid references orders,
  credits int not null,
  kind text not null check (kind in ('earned','bonus','payout')),
  transfer_id text,
  at timestamptz not null default now()
);
create function forbid_change() returns trigger language plpgsql as
$$ begin raise exception 'credit_ledger rows are never edited'; end $$;
create trigger ledger_append_only before update or delete on credit_ledger
  for each row execute function forbid_change();

create table messages (
  id bigserial primary key,
  order_id uuid not null references orders on delete cascade,
  sender_id uuid not null references profiles,
  body text not null check (length(body) <= 1000),
  body_translated text,
  at timestamptz not null default now()
);

-- ---------- Row-level security: read-only policies, no write policies at all ----------
alter table profiles enable row level security;
alter table addresses enable row level security;
alter table guardian_links enable row level security;
alter table items enable row level security;
alter table products enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table order_events enable row level security;
alter table payments enable row level security;
alter table honesty_events enable row level security;
alter table credit_ledger enable row level security;
alter table messages enable row level security;

create function is_guardian_of(senior uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from guardian_links where senior_id = senior and guardian_id = auth.uid() and can_see) $$;
create function my_district() returns text language sql stable security definer set search_path = public as
$$ select district from profiles where id = auth.uid() and role = 'helper' $$;
create function can_see_order(o uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from orders where id = o and
     (receiver_id = auth.uid() or helper_id = auth.uid() or is_guardian_of(receiver_id)
      or (state = 'open' and district = my_district()))) $$;

create policy own on profiles for select to authenticated using (id = auth.uid());
create policy own on addresses for select to authenticated using (user_id = auth.uid());
create policy mine on guardian_links for select to authenticated using (senior_id = auth.uid() or guardian_id = auth.uid());
create policy everyone on items for select to authenticated, anon using (true);
create policy checked on products for select to authenticated, anon using (checked);
-- receiver: own orders; guardian: linked seniors; helper: open orders in their district (no street: it lives in addresses) and accepted ones
create policy visible on orders for select to authenticated using (
  receiver_id = auth.uid() or helper_id = auth.uid() or is_guardian_of(receiver_id)
  or (state = 'open' and district = my_district()));
create policy visible on order_items for select to authenticated using (can_see_order(order_id));
create policy visible on order_events for select to authenticated using (can_see_order(order_id));
create policy visible on messages for select to authenticated using (can_see_order(order_id) and exists
  (select 1 from orders where id = order_id and (receiver_id = auth.uid() or helper_id = auth.uid() or is_guardian_of(receiver_id))));
create policy own on honesty_events for select to authenticated using (helper_id = auth.uid());
create policy own on credit_ledger for select to authenticated using (helper_id = auth.uid());
-- payments: no policy, nobody but the server reads them
