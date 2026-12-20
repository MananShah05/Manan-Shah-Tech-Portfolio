-- Owner-only file share. Run as postgres in this portfolio's Supabase SQL editor.
-- No files are moved or deleted. The owner account must have a confirmed email.
begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('shared-files', 'shared-files', false, 50331648)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create or replace function public.is_file_share_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where id = auth.uid()
      and lower(email) = 'mananshah.ms.01@gmail.com'
      and email_confirmed_at is not null
      and deleted_at is null
  );
$$;
revoke all on function public.is_file_share_owner() from public, anon, authenticated;
grant execute on function public.is_file_share_owner() to authenticated;

drop policy if exists "File share owners can read" on storage.objects;
drop policy if exists "File share owners can upload" on storage.objects;
drop policy if exists "File share owners can update" on storage.objects;
drop policy if exists "File share owners can delete" on storage.objects;
drop policy if exists "File share read" on storage.objects;
drop policy if exists "File share upload" on storage.objects;
drop policy if exists "File share update" on storage.objects;
drop policy if exists "File share delete" on storage.objects;
drop policy if exists "Private files deny anonymous" on storage.objects;
drop policy if exists "Private files require owner" on storage.objects;
drop policy if exists "Private files owner access" on storage.objects;

-- Restrictive policies prevent unrelated permissive policies from granting access.
create policy "Private files deny anonymous" on storage.objects
  as restrictive for all to anon
  using (bucket_id <> 'shared-files') with check (bucket_id <> 'shared-files');
create policy "Private files require owner" on storage.objects
  as restrictive for all to authenticated
  using (bucket_id <> 'shared-files' or (select public.is_file_share_owner()))
  with check (bucket_id <> 'shared-files' or (select public.is_file_share_owner()));
create policy "Private files owner access" on storage.objects
  for all to authenticated
  using (bucket_id = 'shared-files' and (select public.is_file_share_owner()))
  with check (bucket_id = 'shared-files' and (select public.is_file_share_owner()));

commit;
