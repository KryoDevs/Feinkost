-- Feinkost: esquema core + seguridad + menú + pedidos

-- 1) Menú (fuente de verdad en BD; se sincroniza desde app.js)
create table if not exists public.menu_categories (
  key text primary key,
  name text not null,
  position int not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.menu_items (
  id text primary key,
  category_key text not null references public.menu_categories(key) on delete cascade,
  name text not null,
  description text not null default '',
  price int not null check (price >= 0),
  img text,
  featured boolean not null default false,
  available boolean not null default true,
  position int not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists menu_items_category_idx on public.menu_items(category_key);

create table if not exists public.menu_options (
  id text not null,
  item_id text not null references public.menu_items(id) on delete cascade,
  kind text not null check (kind in ('variant','extra')),
  name text not null,
  price int not null default 0 check (price >= 0),
  position int not null default 0,
  primary key (item_id, id)
);

-- 2) Pedidos (ids UUID = capability no adivinable para consultar estado)
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  short_code text generated always as (upper(left(id::text, 6))) stored,
  status text not null default 'pending'
    check (status in ('pending','confirmed','preparing','ready','delivered','cancelled')),
  name text,
  notes text,
  items jsonb not null,
  total int not null check (total >= 0),
  currency text not null default 'CLP',
  pickup_note text,
  payment_method text,
  client_token text,
  source text not null default 'web',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_created_idx on public.orders(created_at desc);
create index if not exists orders_status_idx on public.orders(status);
create index if not exists orders_token_idx on public.orders(client_token);

-- 3) Rate limit por IP (hash) y ventana
create table if not exists public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (bucket, window_start)
);

-- 4) Métricas simples (conteos) para /api/metrics
create table if not exists public.metrics_counters (
  name text primary key,
  value bigint not null default 0
);

-- 5) RLS: el sitio público NO lee la BD directamente; solo la API con service_role
--    (más seguro: precios y disponibilidad se exponen por /api/menu).
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.menu_options enable row level security;
alter table public.orders enable row level security;
alter table public.rate_limits enable row level security;
alter table public.metrics_counters enable row level security;

-- 6) Funciones transaccionales
create or replace function public.bump_metric(p_name text)
returns void language sql security definer as $$
  insert into public.metrics_counters(name, value) values (p_name, 1)
  on conflict (name) do update set value = public.metrics_counters.value + 1;
$$;

create or replace function public.create_order(
  p_name text,
  p_notes text,
  p_items jsonb,
  p_total int,
  p_pickup_note text,
  p_payment_method text,
  p_client_token text
) returns jsonb language plpgsql security definer as $$
declare
  v_id uuid;
  v_created timestamptz;
  v_short text;
begin
  insert into public.orders (name, notes, items, total, pickup_note, payment_method, client_token)
  values (nullif(trim(coalesce(p_name,'')),''), nullif(trim(coalesce(p_notes,'')),''), p_items, p_total, p_pickup_note, p_payment_method, p_client_token)
  returning id, created_at into v_id, v_created;

  select upper(left(v_id::text, 6)) into v_short;
  insert into public.metrics_counters(name, value) values ('orders_created', 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;

  return jsonb_build_object('id', v_id, 'created_at', v_created, 'short_code', v_short, 'total', p_total);
end;
$$;

create or replace function public.update_order_status(p_id uuid, p_status text)
returns jsonb language plpgsql security definer as $$
declare v_updated timestamptz;
begin
  update public.orders set status = p_status, updated_at = now() where id = p_id returning updated_at into v_updated;
  if v_updated is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  insert into public.metrics_counters(name, value) values ('status_' || p_status, 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;
  return jsonb_build_object('ok', true, 'id', p_id, 'status', p_status, 'updated_at', v_updated);
end;
$$;

create or replace function public.bump_rate_limit(p_bucket text, p_window timestamptz)
returns int language plpgsql security definer as $$
declare v_count int;
begin
  insert into public.rate_limits(bucket, window_start, count) values (p_bucket, p_window, 1)
  on conflict (bucket, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  return v_count;
end;
$$;

-- 7) Limpieza de ventanas viejas de rate limit (opcional, manual)
create or replace function public.prune_rate_limits()
returns void language sql security definer as $$
  delete from public.rate_limits where window_start < now() - interval '1 day';
$$;

-- 8) Permisos: solo service_role puede ejecutar/leer (RLS + revoke a anon/authenticated)
revoke all on public.menu_categories, public.menu_items, public.menu_options, public.orders, public.rate_limits, public.metrics_counters from anon, authenticated;
revoke all on function public.bump_metric(text) from anon, authenticated;
revoke all on function public.create_order(text,text,jsonb,int,text,text,text) from anon, authenticated;
revoke all on function public.update_order_status(uuid,text) from anon, authenticated;
revoke all on function public.bump_rate_limit(text,timestampty) from anon, authenticated;
revoke all on function public.prune_rate_limits() from anon, authenticated;
grant execute on function public.bump_metric(text) to service_role;
grant execute on function public.create_order(text,text,jsonb,int,text,text,text) to service_role;
grant execute on function public.update_order_status(uuid,text) to service_role;
grant execute on function public.bump_rate_limit(text,timestampty) to service_role;
grant execute on function public.prune_rate_limits() to service_role;
