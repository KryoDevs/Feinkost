-- Feinkost: armados «a tu gusto» (roll / handroll / sushi con ingredientes a elección)
-- Regla de selección por ítem: build_min y build_max sobre menu_options(kind='extra').
--   build_min null  → ítem normal: los extras son opcionales, sin tope.
--   build_min >= 1  → hay que elegir entre build_min y build_max ingredientes.
alter table public.menu_items
  add column if not exists build_min int check (build_min is null or build_min >= 1),
  add column if not exists build_max int check (build_max is null or build_max >= 1);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'menu_items_build_range_ck'
      and conrelid = 'public.menu_items'::regclass
  ) then
    alter table public.menu_items
      add constraint menu_items_build_range_ck
      check (build_min is null or (build_max is not null and build_max >= build_min));
  end if;
end $$;

comment on column public.menu_items.build_min is
  'Mínimo de ingredientes a elegir (null = extras opcionales sin tope).';
comment on column public.menu_items.build_max is
  'Máximo de ingredientes a elegir cuando build_min está definido.';
