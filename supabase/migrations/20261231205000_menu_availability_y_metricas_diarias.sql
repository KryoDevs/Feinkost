-- Disponibilidad del menú en caliente y métricas por día.
--
-- 1) set_menu_availability(p_id, p_available): el panel (/admin.html) marca un
--    plato como agotado o disponible sin editar la tabla en Supabase.
--    Devuelve {ok:true, id, available} o {ok:false, error:'not_found'}.
-- 2) get_metrics_daily(p_days): ventas y pedidos por día (ventana de los
--    últimos p_days días en la zona horaria del negocio, America/Santiago),
--    los platos más pedidos y el ticket promedio. Los agregados se calculan
--    en SQL para no traer todas las filas a la función de Vercel.
-- 3) Ambas nacen cerradas (solo service_role), igual que el resto de RPC.

-- 1) Disponibilidad de un plato
create or replace function public.set_menu_availability(
  p_id text,
  p_available boolean
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_available boolean;
begin
  update public.menu_items
     set available = coalesce(p_available, true), updated_at = now()
   where id = p_id
   returning available into v_available;
  if v_available is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'available', v_available);
end;
$$;
revoke execute on function public.set_menu_availability(text, boolean) from public, anon, authenticated;
grant execute on function public.set_menu_availability(text, boolean) to service_role;

-- 2) Métricas por día, top de platos y ticket promedio
create or replace function public.get_metrics_daily(p_days integer default 14)
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  with params as (
    select least(greatest(coalesce(p_days, 14), 1), 90) as days
  ),
  tz as (
    select 'America/Santiago'::text as name
  ),
  -- Límite inferior de la ventana: medianoche de hoy (hora de Chile) menos (days-1)
  bounds as (
    select (date_trunc('day', now() at time zone (select name from tz))
            - make_interval(days => (select days from params) - 1)) as start_local
  ),
  o as (
    select
      (created_at at time zone (select name from tz))::date as day,
      status,
      coalesce(total, 0)::bigint as total,
      items
    from public.orders
    where (created_at at time zone (select name from tz))::date >= (select start_local::date from bounds)
  ),
  days as (
    select generate_series(
      (select start_local::date from bounds),
      (now() at time zone (select name from tz))::date,
      interval '1 day'
    )::date as day
  ),
  per_day as (
    select
      d.day,
      count(o.day) filter (where o.status is not null) as orders,
      coalesce(sum(o.total) filter (where o.status <> 'cancelled'), 0)::bigint as revenue,
      count(o.day) filter (where o.status = 'cancelled') as cancelled
    from days d
    left join o on o.day = d.day
    group by d.day
  ),
  line_items as (
    select
      jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) as li,
      o.status
    from public.orders o
    where (o.created_at at time zone (select name from tz))::date >= (select start_local::date from bounds)
  ),
  top_items as (
    select
      coalesce(li->>'itemName', li->>'label', '—') as name,
      coalesce((li->>'qty')::int, 0) as qty,
      coalesce((li->>'subtotal')::bigint, 0) as subtotal
    from line_items
    where status <> 'cancelled'
  ),
  top_agg as (
    select
      name,
      sum(qty)::bigint as qty,
      sum(subtotal)::bigint as revenue
    from top_items
    group by name
    order by qty desc, revenue desc
    limit 10
  )
  select jsonb_build_object(
    'days', (select days from params),
    'timezone', (select name from tz),
    'daily', coalesce(
      (select jsonb_agg(jsonb_build_object(
          'date', to_char(per_day.day, 'YYYY-MM-DD'),
          'orders', per_day.orders,
          'revenueCLP', per_day.revenue,
          'cancelled', per_day.cancelled
        ) order by per_day.day) from per_day),
      '[]'::jsonb
    ),
    'topItems', coalesce(
      (select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'revenueCLP', revenue) order by qty desc)
         from top_agg),
      '[]'::jsonb
    ),
    'avgTicketCLP', coalesce(
      (select case when count(*) = 0 then 0
               else round(avg(total))::bigint end
         from o where status <> 'cancelled'),
      0
    )
  );
$$;
revoke execute on function public.get_metrics_daily(integer) from public, anon, authenticated;
grant execute on function public.get_metrics_daily(integer) to service_role;
