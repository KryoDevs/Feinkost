-- Feedback de clientes: buzón de sugerencias, felicitaciones y reclamos del sitio.
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'suggestion' check (kind in ('suggestion','praise','complaint','other')),
  message text not null check (char_length(message) between 1 and 600),
  contact text,
  source text not null default 'web',
  client_token text,
  handled boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists feedback_client_token_key on public.feedback (client_token) where client_token is not null;
create index if not exists feedback_created_at_idx on public.feedback (created_at desc);

alter table public.feedback enable row level security;
revoke all on table public.feedback from anon, authenticated, public;
grant select, insert, update on table public.feedback to service_role;

create or replace function public.submit_feedback(
  p_kind text,
  p_message text,
  p_contact text default null,
  p_client_token text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_created timestamptz;
  v_message text := left(trim(coalesce(p_message, '')), 600);
  v_contact text := nullif(left(trim(coalesce(p_contact, '')), 80), '');
  v_kind text := coalesce(nullif(trim(p_kind), ''), 'suggestion');
begin
  if v_message = '' then
    return jsonb_build_object('ok', false, 'error', 'empty_message');
  end if;
  if v_kind not in ('suggestion','praise','complaint','other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;
  if p_client_token is not null and p_client_token <> '' then
    select id, created_at into v_id, v_created
      from public.feedback where client_token = p_client_token limit 1;
    if v_id is not null then
      return jsonb_build_object('ok', true, 'id', v_id, 'created_at', v_created, 'idempotent', true);
    end if;
  end if;
  insert into public.feedback (kind, message, contact, client_token)
  values (v_kind, v_message, v_contact, nullif(p_client_token, ''))
  returning id, created_at into v_id, v_created;

  insert into public.metrics_counters(name, value) values ('feedback_received', 1)
    on conflict (name) do update set value = public.metrics_counters.value + 1;

  return jsonb_build_object('ok', true, 'id', v_id, 'created_at', v_created);
end;
$$;

revoke all on function public.submit_feedback(text, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_feedback(text, text, text, text) to service_role;
