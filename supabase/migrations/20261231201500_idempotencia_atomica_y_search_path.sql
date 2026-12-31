-- Idempotencia atómica y endurecimiento de RPC.
--
-- 1) orders.client_token pasa a tener índice ÚNICO parcial: dos reintentos
--    simultáneos del mismo carrito ya no pueden crear dos pedidos.
-- 2) create_order y submit_feedback dejan de hacer "select y luego insert"
--    (carrera) y pasan a INSERT ... ON CONFLICT: si el token ya existe,
--    devuelven la fila original con 'idempotent': true y no tocan contadores.
-- 3) update_order_status valida el estado también en la BD (defensa en
--    profundidad; la API ya lo valida).
-- 4) search_path = public, pg_temp en todas las funciones SECURITY DEFINER.

-- 1) Unicidad de client_token en pedidos (parcial: los NULL no cuentan)
create unique index if not exists orders_client_token_key
  on public.orders (client_token) where client_token is not null;

-- El índice no único anterior queda cubierto por el único parcial
drop index if exists public.orders_token_idx;

-- La sobrecarga de 7 argumentos (wrapper de la migración de pickup_time) ya no
-- existe en producción: la API siempre llama a la de 8. Se elimina aquí para
-- que reproducir el repo desde cero termine en el mismo estado que la BD real.
drop function if exists public.create_order(text,text,jsonb,integer,text,text,text);

-- 2) create_order atómico e idempotente
create or replace function public.create_order(
  p_name text,
  p_notes text,
  p_items jsonb,
  p_total integer,
  p_pickup_note text,
  p_payment_method text,
  p_client_token text,
  p_pickup_time text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_id uuid;
  v_created timestamptz;
  v_short text;
  v_total integer;
  v_status text;
  v_pickup text;
  v_token text := nullif(p_client_token, '');
  v_pickup_in text := nullif(trim(coalesce(p_pickup_time, '')), '');
begin
  if v_token is null then
    insert into public.orders (name, notes, items, total, pickup_note, payment_method, client_token, pickup_time)
    values (
      nullif(trim(coalesce(p_name,'')),''),
      nullif(trim(coalesce(p_notes,'')),''),
      p_items, p_total, p_pickup_note, p_payment_method, null, v_pickup_in
    )
    returning id, created_at into v_id, v_created;
  else
    insert into public.orders (name, notes, items, total, pickup_note, payment_method, client_token, pickup_time)
    values (
      nullif(trim(coalesce(p_name,'')),''),
      nullif(trim(coalesce(p_notes,'')),''),
      p_items, p_total, p_pickup_note, p_payment_method, v_token, v_pickup_in
    )
    on conflict (client_token) where client_token is not null do nothing
    returning id, created_at into v_id, v_created;

    if v_id is null then
      -- Otro intento idéntico ganó la carrera: devolver el pedido ya creado
      -- tal como está (estado y hora de retiro incluidos), sin contar de nuevo.
      select id, created_at, upper(left(id::text, 6)), total, status, pickup_time
        into v_id, v_created, v_short, v_total, v_status, v_pickup
        from public.orders
        where client_token = v_token;
      return jsonb_build_object(
        'id', v_id,
        'created_at', v_created,
        'short_code', v_short,
        'total', v_total,
        'status', v_status,
        'pickup_time', v_pickup,
        'idempotent', true
      );
    end if;
  end if;

  select upper(left(v_id::text, 6)) into v_short;
  insert into public.metrics_counters(name, value) values ('orders_created', 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;

  return jsonb_build_object(
    'id', v_id,
    'created_at', v_created,
    'short_code', v_short,
    'total', p_total,
    'status', 'pending',
    'pickup_time', v_pickup_in
  );
end;
$function$;

revoke all on function public.create_order(text,text,jsonb,integer,text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_order(text,text,jsonb,integer,text,text,text,text) to service_role;

-- 2b) submit_feedback atómico e idempotente
create or replace function public.submit_feedback(
  p_kind text,
  p_message text,
  p_contact text default null,
  p_client_token text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_id uuid;
  v_created timestamptz;
  v_message text := left(trim(coalesce(p_message, '')), 600);
  v_contact text := nullif(left(trim(coalesce(p_contact, '')), 80), '');
  v_kind text := coalesce(nullif(trim(p_kind), ''), 'suggestion');
  v_token text := nullif(p_client_token, '');
begin
  if v_message = '' then
    return jsonb_build_object('ok', false, 'error', 'empty_message');
  end if;
  if v_kind not in ('suggestion','praise','complaint','other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;

  if v_token is null then
    insert into public.feedback (kind, message, contact, client_token)
    values (v_kind, v_message, v_contact, null)
    returning id, created_at into v_id, v_created;
  else
    insert into public.feedback (kind, message, contact, client_token)
    values (v_kind, v_message, v_contact, v_token)
    on conflict (client_token) where client_token is not null do nothing
    returning id, created_at into v_id, v_created;

    if v_id is null then
      select id, created_at into v_id, v_created
        from public.feedback where client_token = v_token;
      return jsonb_build_object('ok', true, 'id', v_id, 'created_at', v_created, 'idempotent', true);
    end if;
  end if;

  insert into public.metrics_counters(name, value) values ('feedback_received', 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;

  return jsonb_build_object('ok', true, 'id', v_id, 'created_at', v_created);
end;
$function$;

revoke all on function public.submit_feedback(text,text,text,text) from public, anon, authenticated;
grant execute on function public.submit_feedback(text,text,text,text) to service_role;

-- 3) update_order_status: validar el estado antes de tocar la fila
create or replace function public.update_order_status(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare v_updated timestamptz;
begin
  if p_status is null or p_status not in ('pending','confirmed','preparing','ready','delivered','cancelled') then
    return jsonb_build_object('ok', false, 'error', 'invalid_status');
  end if;
  update public.orders set status = p_status, updated_at = now() where id = p_id returning updated_at into v_updated;
  if v_updated is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  insert into public.metrics_counters(name, value) values ('status_' || p_status, 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;
  return jsonb_build_object('ok', true, 'id', p_id, 'status', p_status, 'updated_at', v_updated);
end;
$function$;

revoke all on function public.update_order_status(uuid,text) from public, anon, authenticated;
grant execute on function public.update_order_status(uuid,text) to service_role;

-- 4) search_path con pg_temp en las funciones que aún no lo tenían
alter function public.get_metrics() set search_path = public, pg_temp;
alter function public.mark_feedback_handled(uuid, boolean) set search_path = public, pg_temp;
