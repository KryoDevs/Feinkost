-- Hora de retiro solicitada por el cliente (HH:MM, hora local de Chile).
-- Se guarda como texto para no depender de zona horaria y poder validarla en el API.
alter table public.orders add column if not exists pickup_time text;

-- create_order con pickup_time (misma firma + 1 argumento al final)
drop function if exists public.create_order(text,text,jsonb,int,text,text,text,text);
create or replace function public.create_order(
  p_name text,
  p_notes text,
  p_items jsonb,
  p_total int,
  p_pickup_note text,
  p_payment_method text,
  p_client_token text,
  p_pickup_time text default null
) returns jsonb language plpgsql security definer as $$
declare
  v_id uuid;
  v_created timestamptz;
  v_short text;
begin
  insert into public.orders (name, notes, items, total, pickup_note, payment_method, client_token, pickup_time)
  values (
    nullif(trim(coalesce(p_name,'')),''),
    nullif(trim(coalesce(p_notes,'')),''),
    p_items, p_total, p_pickup_note, p_payment_method, p_client_token,
    nullif(trim(coalesce(p_pickup_time,'')),'')
  )
  returning id, created_at into v_id, v_created;

  select upper(left(v_id::text, 6)) into v_short;
  insert into public.metrics_counters(name, value) values ('orders_created', 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;

  return jsonb_build_object('id', v_id, 'created_at', v_created, 'short_code', v_short, 'total', p_total, 'pickup_time', nullif(trim(coalesce(p_pickup_time,'')),''));
end;
$$;

revoke all on function public.create_order(text,text,jsonb,int,text,text,text,text) from anon, authenticated;
grant execute on function public.create_order(text,text,jsonb,int,text,text,text,text) to service_role;

-- Compatibilidad: la versión de 7 argumentos delega en la de 8 (pickup_time null)
create or replace function public.create_order(
  p_name text, p_notes text, p_items jsonb, p_total int,
  p_pickup_note text, p_payment_method text, p_client_token text
) returns jsonb language sql security definer as $$
  select public.create_order($1, $2, $3, $4, $5, $6, $7, null::text);
$$;
revoke all on function public.create_order(text,text,jsonb,int,text,text,text) from anon, authenticated;
grant execute on function public.create_order(text,text,jsonb,int,text,text,text) to service_role;

-- consulta pública del pedido incluye la hora de retiro (sin datos personales)
create or replace function public.get_order_public(p_id uuid)
returns jsonb language sql security definer as $$
  select jsonb_build_object(
    'id', o.id,
    'short_code', o.short_code,
    'status', o.status,
    'total', o.total,
    'currency', o.currency,
    'created_at', o.created_at,
    'updated_at', o.updated_at,
    'pickup_time', o.pickup_time,
    'items', coalesce((select jsonb_agg(jsonb_build_object('label', l->>'label', 'qty', (l->>'qty')::int, 'subtotal', (l->>'subtotal')::int)) from jsonb_array_elements(o.items) l), '[]'::jsonb)
  )
  from public.orders o where o.id = p_id;
$$;
revoke all on function public.get_order_public(uuid) from anon, authenticated;
grant execute on function public.get_order_public(uuid) to service_role;