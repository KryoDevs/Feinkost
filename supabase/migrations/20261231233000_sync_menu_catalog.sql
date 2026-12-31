-- Feinkost: publicar la carta desde la app (una sola operación atómica).
--
-- sync_menu_catalog(p_categories, p_items, p_options, p_force) reemplaza por
-- completo menu_categories / menu_items / menu_options con el catálogo que
-- envía la API (derivado de CATS en app.js). Todo o nada: si algo falla, no
-- cambia nada.
--
-- Protección anti-borrado: si el catálogo nuevo trae menos de la mitad de
-- platos que la carta actual, devuelve {ok:false, error:"would_shrink"} sin
-- tocar la BD salvo p_force = true (así una prueba o un payload incompleto no
-- deja el menú vacío).
--
-- La usa POST /api/admin/menu { action:"sync" } (panel del local) y queda
-- disponible para CLI/CI. Sustituye al viejo flujo de pegar SQL a mano.
create or replace function public.sync_menu_catalog(
  p_categories jsonb,
  p_items jsonb,
  p_options jsonb,
  p_force boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cat int;
  v_items int;
  v_opts int;
  v_before int;
begin
  if p_categories is null or jsonb_typeof(p_categories) <> 'array' or jsonb_array_length(p_categories) = 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_categories',
      'message', 'El catálogo no trae categorías.');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_items',
      'message', 'El catálogo no trae platos.');
  end if;
  if p_options is null or jsonb_typeof(p_options) <> 'array' then
    p_options := '[]'::jsonb;
  end if;

  -- Protección anti-borrado: la función reemplaza la carta completa. Si el
  -- catálogo entrante tiene menos de la mitad de platos que el actual, se
  -- rechaza salvo p_force = true (evita dejar la carta vacía por un payload
  -- incompleto o una prueba manual por error).
  select count(*) into v_before from public.menu_items;
  if v_before > 0
     and not coalesce(p_force, false)
     and jsonb_array_length(p_items) * 2 < v_before then
    return jsonb_build_object(
      'ok', false,
      'error', 'would_shrink',
      'message', format('El catálogo nuevo tiene %s platos y la carta actual %s; usa force si es intencional.',
                        jsonb_array_length(p_items), v_before)
    );
  end if;

  -- Los hijos primero (FK menu_options → menu_items → menu_categories)
  delete from public.menu_options;
  delete from public.menu_items;
  delete from public.menu_categories;

  insert into public.menu_categories(key, name, position, updated_at)
  select
    coalesce(nullif(trim(c->>'key'), ''), ''),
    coalesce(nullif(trim(c->>'name'), ''), c->>'key'),
    coalesce((c->>'position')::int, 0),
    now()
  from jsonb_array_elements(p_categories) c
  where nullif(trim(c->>'key'), '') is not null;

  insert into public.menu_items(
    id, category_key, name, description, price, img, featured, available,
    position, build_min, build_max, updated_at
  )
  select
    coalesce(nullif(trim(i->>'id'), ''), ''),
    coalesce(nullif(trim(i->>'category_key'), ''), ''),
    coalesce(nullif(trim(i->>'name'), ''), i->>'id'),
    coalesce(i->>'description', ''),
    greatest(coalesce((i->>'price')::int, 0), 0),
    nullif(i->>'img', ''),
    coalesce((i->>'featured')::boolean, false),
    coalesce((i->>'available')::boolean, true),
    coalesce((i->>'position')::int, 0),
    nullif((i->>'build_min')::int, 0),
    nullif((i->>'build_max')::int, 0),
    now()
  from jsonb_array_elements(p_items) i
  where nullif(trim(i->>'id'), '') is not null;

  insert into public.menu_options(id, item_id, kind, name, price, position)
  select
    coalesce(nullif(trim(o->>'id'), ''), ''),
    coalesce(nullif(trim(o->>'item_id'), ''), ''),
    case when o->>'kind' = 'variant' then 'variant' else 'extra' end,
    coalesce(nullif(trim(o->>'name'), ''), o->>'id'),
    greatest(coalesce((o->>'price')::int, 0), 0),
    coalesce((o->>'position')::int, 0)
  from jsonb_array_elements(p_options) o
  where nullif(trim(o->>'id'), '') is not null
    and nullif(trim(o->>'item_id'), '') is not null;

  select count(*) into v_cat from public.menu_categories;
  select count(*) into v_items from public.menu_items;
  select count(*) into v_opts from public.menu_options;

  return jsonb_build_object(
    'ok', true,
    'counts', jsonb_build_object('categories', v_cat, 'items', v_items, 'options', v_opts)
  );
exception
  when others then
    -- La transacción de la función es atómica: al lanzar, PL/pgSQL revierte
    return jsonb_build_object('ok', false, 'error', 'sync_failed', 'message', sqlerrm);
end;
$$;

revoke execute on function public.sync_menu_catalog(jsonb, jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.sync_menu_catalog(jsonb, jsonb, jsonb, boolean) to service_role;

comment on function public.sync_menu_catalog(jsonb, jsonb, jsonb, boolean) is
  'Reemplaza la carta (categorías, platos y opciones) de forma atómica. La llama /api/admin/menu al publicar. Se niega a vaciar la carta (menos del 50 % de platos) salvo p_force=true.';
