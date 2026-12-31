-- Poda de rate_limits sin pg_cron: bump_rate_limit borra ventanas viejas
-- (más de 1 día) en ~1 de cada 50 llamadas, dentro de la misma transacción.
create index if not exists rate_limits_window_idx on public.rate_limits (window_start);

create or replace function public.bump_rate_limit(p_bucket text, p_window timestamptz)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_count int;
begin
  insert into public.rate_limits(bucket, window_start, count) values (p_bucket, p_window, 1)
  on conflict (bucket, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  if random() < 0.02 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_count;
end;
$$;

revoke execute on function public.bump_rate_limit(text, timestamptz) from public, anon, authenticated;
grant execute on function public.bump_rate_limit(text, timestamptz) to service_role;