-- Corrección: orders.items se estaba guardando DOBLE CODIFICADO.
--
-- La API llamaba a create_order con `p_items: JSON.stringify(lines)`: PostgREST
-- recibía el parámetro jsonb como un STRING que contenía el JSON, así que la
-- columna guardaba un escalar de tipo string (jsonb_typeof = 'string') y no un
-- array. Consecuencia: /api/order y /api/admin/orders devolvían `items` que no
-- era un array → el pedido se veía SIN líneas en el panel y en la consulta
-- pública (el total sí, porque va aparte).
--
-- Se corrige en tres capas:
--   1) La API manda el array real (api/orders.js) — el arreglo principal.
--   2) create_order normaliza en la BD: si p_items llega como string JSON
--      (array dentro de un string), lo desenvuelve antes de guardar.
--   3) Se reparan los pedidos ya guardados con el problema.
-- La idempotencia y el resto de la firma no cambian.

-- 3) Reparación de filas afectadas (escalar string que contiene un array JSON).
--    Fila a fila y con manejo de errores: si un valor no fuera JSON válido se
--    avisa y se deja como está, sin abortar el resto de la reparación.
do $$
declare r record;
begin
  for r in select id, (items #>> '{}') as txt
             from public.orders
            where jsonb_typeof(items) = 'string'
  loop
    begin
      if left(btrim(r.txt), 1) = '[' then
        update public.orders
           set items = r.txt::jsonb
         where id = r.id
           and jsonb_typeof(items) = 'string';
      end if;
    exception when others then
      raise notice 'pedido %: no se pudo desenvolver items (%)', r.id, sqlerrm;
    end;
  end loop;
end
$$;

-- 2) create_order robusto: normaliza p_items igual que create_order ya validaba
--    el resto. Misma firma de 8 argumentos, misma idempotencia.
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
as $$
declare
  v_id uuid;
  v_created timestamptz;
  v_short text;
  v_total integer;
  v_status text;
  v_pickup text;
  v_token text := nullif(p_client_token, '');
  v_pickup_in text := nullif(trim(coalesce(p_pickup_time, '')), '');
  v_items jsonb := p_items;
begin
  -- Defensa: si llega un string JSON con un array dentro, desenvolverlo.
  if jsonb_typeof(v_items) = 'string' and left(btrim(v_items #>> '{}'), 1) = '[' then
    begin
      v_items := (v_items #>> '{}')::jsonb;
    exception when others then
      v_items := p_items; -- no era JSON válido: se guarda tal cual (como antes)
    end;
  end if;

  if v_token is null then
    insert into public.orders (name, notes, items, total, pickup_note, payment_method, client_token, pickup_time)
    values (
      nullif(trim(coalesce(p_name,'')),''),
      nullif(trim(coalesce(p_notes,'')),''),
      v_items, p_total, p_pickup_note, p_payment_method, null, v_pickup_in
    )
    returning id, created_at into v_id, v_created;
  else
    insert into public.orders (name, notes, items, total, pickup_note, payment_method, client_token, pickup_time)
    values (
      nullif(trim(coalesce(p_name,'')),''),
      nullif(trim(coalesce(p_notes,'')),''),
      v_items, p_total, p_pickup_note, p_payment_method, v_token, v_pickup_in
    )
    on conflict (client_token) where client_token is not null do nothing
    returning id, created_at into v_id, v_created;

    if v_id is null then
      -- Otro intento idéntico ganó la carrera: devolver el pedido ya creado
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
$$;
revoke all on function public.create_order(text,text,jsonb,integer,text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_order(text,text,jsonb,integer,text,text,text,text) to service_role;
