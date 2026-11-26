-- =========================================================
-- SWEET CRUMBS ORDERING SYSTEM — SUPABASE SCHEMA
-- Paste this whole file into Supabase → SQL Editor → Run.
-- Safe to run again later: it only adds what is missing and refreshes the rules.
--
-- Who is who:
--   anon          = customers using the shop link (no login)
--   authenticated = owners logged in to the admin page (you and your partner)
-- IMPORTANT: in Authentication settings, turn OFF "Allow new users to sign up",
-- so the only logged-in users are the owner accounts you create yourself.
-- =========================================================

-- ---------- PRODUCTS ----------
create table if not exists public.products (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  category     text not null default 'Savory',
  description  text default '',
  price        numeric(10,2) not null check (price >= 0),
  cost         numeric(10,2) not null default 0 check (cost >= 0),  -- unit cost (for costing / COGS)
  image_url    text,
  is_available boolean not null default true,
  created_at   timestamptz not null default now()
);

-- ---------- ORDERS ----------
create table if not exists public.orders (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique,
  customer_name  text not null,
  phone          text,                       -- optional for orders you enter yourself
  address        text,
  fulfillment    text not null,
  schedule_date  date not null,
  schedule_time  text not null default '',
  payment_method text not null check (payment_method in ('gcash','cash')),
  notes          text,
  items          jsonb not null,             -- [{product_id, name, price, cost, qty}]
  subtotal       numeric(10,2) not null default 0,
  delivery_fee   numeric(10,2) not null default 0,
  total          numeric(10,2) not null default 0,
  total_cost     numeric(10,2) not null default 0,
  tracking_url   text,                       -- Lalamove / courier share link
  paid           boolean not null default false,
  manual         boolean not null default false,  -- entered by an owner (Viber / in person)
  status         text not null default 'pending'
                 check (status in ('pending','confirmed','baking','ready','out_for_delivery','completed','cancelled')),
  created_at     timestamptz not null default now()
);

-- Bring older versions of this table up to date
alter table public.orders add column if not exists tracking_url text;
alter table public.orders add column if not exists paid boolean not null default false;
alter table public.orders add column if not exists manual boolean not null default false;
alter table public.orders alter column phone drop not null;
alter table public.orders alter column schedule_time set default '';
alter table public.orders drop constraint if exists orders_fulfillment_check;
alter table public.orders add constraint orders_fulfillment_check check (fulfillment in ('pickup','office','delivery'));
create index if not exists orders_created_idx on public.orders (created_at desc);
create index if not exists orders_schedule_idx on public.orders (schedule_date);

-- ---------- SETTINGS (one row, edited in Admin → Settings) ----------
create table if not exists public.settings (
  id         int primary key default 1 check (id = 1),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.settings (id, data) values (1, '{}'::jsonb) on conflict (id) do nothing;
alter table public.settings drop constraint if exists settings_size_check;
alter table public.settings add constraint settings_size_check check (pg_column_size(data) < 8000);

-- ---------- TRIGGER: check and price every new order on the server ----------
-- Customers: prices come from the products table, settings are enforced
--   (accepting orders, delivery options, earliest date, time slots).
-- Owners: may enter any date, a custom price per line, hidden products, no phone.
create or replace function public.price_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_owner  boolean := coalesce(auth.role(), 'anon') = 'authenticated';
  cfg       jsonb;
  it        jsonb;
  p         record;
  q         int;
  unit      numeric;
  sub       numeric := 0;
  cst       numeric := 0;
  new_items jsonb := '[]'::jsonb;
  today_mnl date := (now() at time zone 'Asia/Manila')::date;
  now_mnl   time := (now() at time zone 'Asia/Manila')::time;
  lead      int;
begin
  select data into cfg from settings where id = 1;
  cfg := coalesce(cfg, '{}'::jsonb);

  -- ---- Clean the text fields ----
  new.customer_name := btrim(coalesce(new.customer_name, ''));
  new.phone         := nullif(regexp_replace(coalesce(new.phone, ''), '[\s-]', '', 'g'), '');
  new.address       := nullif(btrim(coalesce(new.address, '')), '');
  new.notes         := nullif(btrim(coalesce(new.notes, '')), '');
  new.code          := upper(btrim(coalesce(new.code, '')));
  new.schedule_time := btrim(coalesce(new.schedule_time, ''));

  if length(new.customer_name) not between (case when is_owner then 1 else 2 end) and 80 then
    raise exception 'Invalid name';
  end if;
  if is_owner then
    if new.phone is not null and new.phone !~ '^\+?[0-9]{7,15}$' then raise exception 'Invalid phone number'; end if;
  else
    if coalesce(new.phone, '') !~ '^(09|\+639)[0-9]{9}$' then raise exception 'Invalid phone number'; end if;
  end if;
  if new.code !~ '^[A-Z]{1,5}-[A-Z0-9]{6}$' then raise exception 'Invalid order code'; end if;
  if length(coalesce(new.address, '')) > 300 then raise exception 'Address too long'; end if;
  if length(coalesce(new.notes, '')) > 500 then raise exception 'Notes too long'; end if;
  if length(new.schedule_time) > 20 then raise exception 'Invalid time'; end if;
  if new.fulfillment = 'delivery' and length(coalesce(new.address, '')) < 5 then
    raise exception 'Delivery address required';
  end if;
  if new.fulfillment <> 'delivery' then new.address := null; end if;

  -- ---- Customer-only rules from Admin → Settings ----
  if not is_owner then
    if coalesce((cfg->>'accepting')::boolean, true) = false then
      raise exception 'We are not taking orders right now';
    end if;
    if coalesce((cfg->>(new.fulfillment || 'Enabled'))::boolean, true) = false then
      raise exception 'That delivery option is not available';
    end if;
    lead := coalesce(nullif(cfg->>'leadDays', '')::int, 1);
    if coalesce(cfg->>'cutoffTime', '') ~ '^\d\d:\d\d$' and now_mnl >= (cfg->>'cutoffTime')::time then
      lead := lead + 1;
    end if;
    if new.schedule_date < today_mnl + lead then
      raise exception 'Please choose a later date';
    end if;
    if new.schedule_date > today_mnl + 60 then
      raise exception 'Please choose a date within the next 2 months';
    end if;
    if jsonb_typeof(cfg->'timeSlots') = 'array'
       and not (cfg->'timeSlots') ? new.schedule_time then
      raise exception 'Please choose one of the time slots';
    end if;
  end if;

  -- ---- Items: re-priced from the products table ----
  if jsonb_typeof(new.items) <> 'array' or jsonb_array_length(new.items) = 0
     or jsonb_array_length(new.items) > 30 then
    raise exception 'Invalid items';
  end if;

  for it in select * from jsonb_array_elements(new.items) loop
    if coalesce(it->>'qty', '') !~ '^[0-9]{1,2}$' then raise exception 'Invalid quantity'; end if;
    if coalesce(it->>'product_id', '') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'Invalid product'; end if;
    q := (it->>'qty')::int;
    if q < 1 or q > 99 then raise exception 'Invalid quantity'; end if;

    select id, name, price, cost into p
    from products
    where id = (it->>'product_id')::uuid and (is_available or is_owner);
    if not found then
      raise exception 'A product in your cart is no longer available';
    end if;

    -- Owners may set their own price per line (e.g. a ₱130 intro price)
    if is_owner and coalesce(it->>'price', '') ~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then
      unit := (it->>'price')::numeric;
    else
      unit := p.price;
    end if;

    sub := sub + unit * q;
    cst := cst + p.cost * q;
    new_items := new_items || jsonb_build_object(
      'product_id', p.id, 'name', p.name, 'price', unit, 'cost', p.cost, 'qty', q);
  end loop;

  new.items        := new_items;
  new.subtotal     := sub;
  new.total_cost   := cst;
  new.delivery_fee := 0;   -- rider fee is paid to the courier (match CONFIG.deliveryFee)
  new.total        := sub + new.delivery_fee;
  new.tracking_url := null;   -- set later by an owner after booking the rider
  new.created_at   := now();
  if not is_owner then
    new.status := 'pending';  new.paid := false;  new.manual := false;   -- customers can't set these
  end if;
  return new;
end;
$$;

drop trigger if exists orders_price on public.orders;
create trigger orders_price
  before insert on public.orders
  for each row execute function public.price_order();

-- ---------- EXTRA LIMITS (apply to owner edits too) ----------
alter table public.products drop constraint if exists products_text_limits;
alter table public.products add constraint products_text_limits check (
  length(name) between 1 and 80 and length(category) between 1 and 40
  and length(coalesce(description, '')) <= 400
  and (image_url is null or length(image_url) <= 500 and (
        image_url ~* '^https?://'
        or image_url ~* '^[a-z0-9_-]+(/[a-z0-9_-]+)*\.(jpe?g|png|webp|avif)$'))
);
alter table public.orders drop constraint if exists orders_tracking_url_check;
alter table public.orders add constraint orders_tracking_url_check check (
  tracking_url is null or (tracking_url ~* '^https?://' and length(tracking_url) <= 500)
);

-- ---------- TABLE ACCESS (the row rules below then decide what each user may see/do) ----------
grant usage on schema public to anon, authenticated;
grant insert on public.orders to anon;
grant select on public.settings to anon;
grant select, insert, update, delete on public.orders, public.products, public.settings to authenticated;

-- ---------- ROW LEVEL SECURITY ----------
alter table public.products enable row level security;
alter table public.orders   enable row level security;
alter table public.settings enable row level security;

-- Products: customers see available items (cost column hidden below); owners manage all
drop policy if exists "public read products" on public.products;
create policy "public read products" on public.products
  for select to anon using (is_available);

drop policy if exists "owner manage products" on public.products;
create policy "owner manage products" on public.products
  for all to authenticated using (true) with check (true);

-- Hide the cost column from the public
revoke select on public.products from anon;
grant select (id, name, category, description, price, image_url, is_available, created_at)
  on public.products to anon;

-- Orders: customers can only place one; owners read, add, update and delete
drop policy if exists "anyone place order" on public.orders;
create policy "anyone place order" on public.orders
  for insert to anon with check (status = 'pending');

drop policy if exists "owner add orders" on public.orders;
create policy "owner add orders" on public.orders
  for insert to authenticated with check (true);

drop policy if exists "owner read orders" on public.orders;
create policy "owner read orders" on public.orders
  for select to authenticated using (true);

drop policy if exists "owner update orders" on public.orders;
create policy "owner update orders" on public.orders
  for update to authenticated using (true) with check (true);

drop policy if exists "owner delete orders" on public.orders;
create policy "owner delete orders" on public.orders
  for delete to authenticated using (true);

-- Settings: everyone can read them (shop name, GCash, time slots…); only owners change them
drop policy if exists "public read settings" on public.settings;
create policy "public read settings" on public.settings
  for select to anon, authenticated using (true);

drop policy if exists "owner change settings" on public.settings;
create policy "owner change settings" on public.settings
  for all to authenticated using (true) with check (id = 1);

-- ---------- ORDER TRACKING (public, by code only) ----------
drop function if exists public.track_order(text);
create or replace function public.track_order(p_code text)
returns table (
  code text, customer_name text, fulfillment text, schedule_date date,
  schedule_time text, total numeric, status text, tracking_url text, created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select o.code,
         split_part(o.customer_name, ' ', 1),   -- first name only, for privacy
         o.fulfillment, o.schedule_date, o.schedule_time,
         o.total, o.status, o.tracking_url, o.created_at
  from orders o
  where o.code = upper(trim(p_code))
  limit 1;
$$;
revoke all on function public.track_order(text) from public;
grant execute on function public.track_order(text) to anon, authenticated;
revoke all on function public.price_order() from public, anon, authenticated;

-- ---------- LIVE ALERTS: send new orders to the logged-in admin app (Realtime) ----------
-- Realtime follows the read rules above, so only owners receive order data.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders') then
    alter publication supabase_realtime add table public.orders;
  end if;
end $$;

-- No starter menu: add your products in the admin page → Products.
