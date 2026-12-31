create or replace function public.mark_feedback_handled(p_id uuid, p_handled boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.feedback set handled = coalesce(p_handled, true) where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'handled', coalesce(p_handled, true));
end;
$$;

revoke all on function public.mark_feedback_handled(uuid, boolean) from public, anon, authenticated;
grant execute on function public.mark_feedback_handled(uuid, boolean) to service_role;
