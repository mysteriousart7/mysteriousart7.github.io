-- Keep the reserved owner binding intact. No existing role is changed here.
alter table public.studio_accounts
  drop constraint sole_admin,
  add constraint studio_owner_binding check (
    (artist_id = 'yuqi' and username = 'admin' and role = 'admin')
    or (artist_id <> 'yuqi' and username not in ('admin', 'yuqi'))
  );

-- The upload function validates each file. Keep the bucket private and its
-- existing 20 MiB per-object limit. No browser storage permissions are added.
update storage.buckets
set allowed_mime_types = array['image/jpeg','image/webp','video/mp4','video/webm']
where id = 'studio-media' and public = false;
