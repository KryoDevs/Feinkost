-- Endurecimiento: las RPC del backend solo las ejecuta service_role (la API).
-- 1) Funciones existentes abiertas a anon/authenticated/PUBLIC
revoke execute on function public.bump_metric(text) from public, anon, authenticated;
revoke execute on function public.bump_rate_limit(text, timestamptz) from public, anon, authenticated;
revoke execute on function public.create_order(text,text,jsonb,integer,text,text,text,text) from public, anon, authenticated;
revoke execute on function public.get_order_public(uuid) from public, anon, authenticated;
revoke execute on function public.is_admin(uuid) from public, anon, authenticated;
revoke execute on function public.prune_rate_limits() from public, anon, authenticated;
revoke execute on function public.update_order_status(uuid, text) from public, anon, authenticated;
revoke execute on function public.submit_feedback(text,text,text,text) from public, anon, authenticated;
revoke execute on function public.mark_feedback_handled(uuid, boolean) from public, anon, authenticated;

-- 2) Que las funciones futuras no nazcan abiertas (los privilegios por defecto
--    se SUMAN a los de SQL: EXECUTE para PUBLIC; hay que quitarlos explícitamente)
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public grant execute on functions to service_role;

-- 3) Métricas agregadas en SQL (evita traer todas las filas a la función de Vercel)
create or replace function public.get_metrics()
returns jsonb
language sql
security definer
set search_path to 'public'
as $$
  with o as (
    select status, coalesce(total, 0)::bigint as total, created_at from public.orders
  ),
  d as (select date_trunc('day', now()) as start),
  f as (select kind, handled from public.feedback)
  select jsonb_build_object(
    'orders', jsonb_build_object(
      'total', (select count(*) from o),
      'byStatus', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) as n from o group by status) s), '{}'::jsonb),
      'revenueCLP', coalesce((select sum(total) from o where status <> 'cancelled'), 0),
      'today', (select count(*) from o, d where o.created_at >= d.start),
      'todayRevenueCLP', coalesce((select sum(total) from o, d where o.created_at >= d.start and o.status <> 'cancelled'), 0)
    ),
    'feedback', jsonb_build_object(
      'total', (select count(*) from f),
      'pending', (select count(*) from f where not handled),
      'byKind', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) as n from f group by kind) s), '{}'::jsonb)
    ),
    'counters', coalesce((select jsonb_object_agg(name, value) from public.metrics_counters), '{}'::jsonb)
  );
$$;
revoke execute on function public.get_metrics() from public, anon, authenticated;
grant execute on function public.get_metrics() to service_role;