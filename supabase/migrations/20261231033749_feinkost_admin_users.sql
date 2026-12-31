-- Usuarios administradores (referencian auth.users de Supabase Auth)
create table if not exists public.admin_users (
  user_id uuid primary key,
  email text not null,
  created_at timestamptz not null default now()
);
alter table public.admin_users enable row level security;
revoke all on public.admin_users from anon, authenticated;

-- Función auxiliar: quién es admin (la usan policies si se require)
create or replace function public.is_admin(p_user uuid)
returns boolean language sql security definer as $$
  select exists(select 1 from public.admin_users where user_id = p_user);
$$;
revoke all on function public.is_admin(uuid) from anon, authenticated;
grant execute on function public.is_admin(uuid) to service_role;