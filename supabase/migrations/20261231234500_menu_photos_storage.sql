-- Feinkost: fotos del menú en Supabase Storage (bucket público `menu`).
--
-- El panel sube la foto ya recortada/comprimida (WebP) por /api/admin/photo,
-- que usa la service_role. Aquí se crea el bucket y se deja lectura pública
-- de sus objetos (las fotos se muestran en la web), pero NADIE puede escribir
-- salvo la service_role (que ignora RLS): las policies son solo de SELECT.
--
-- La URL pública queda: https://<ref>.supabase.co/storage/v1/object/public/menu/<archivo>
-- y es la que se guarda en menu_items.img.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu', 'menu', true, 1048576, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Lectura pública del bucket (la web muestra las fotos sin sesión)
drop policy if exists "menu_photos_public_read" on storage.objects;
create policy "menu_photos_public_read"
  on storage.objects for select
  using (bucket_id = 'menu');

-- Sin policies de INSERT/UPDATE/DELETE: solo la service_role (la API) escribe.
-- (Los privilegios de tabla de storage.objects para anon/authenticated ya
-- limitan a SELECT vía RLS; la service_role los sobrepasa.)
