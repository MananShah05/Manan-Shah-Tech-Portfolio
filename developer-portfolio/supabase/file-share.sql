-- ─────────────────────────────────────────────────────────────────────────────
-- Private file share (the portfolio's /#/files tab) — Supabase Setup
--
-- Run this in Supabase Dashboard → SQL Editor → New query → Run.
-- This sets up the 'shared-files' storage bucket and allows direct access
-- via the portfolio's password-protected access gateway.
--
-- Safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Create or update private storage bucket for file sharing.
insert into storage.buckets (id, name, public, file_size_limit)
values ('shared-files', 'shared-files', false, 262144000)
on conflict (id) do update set public = false, file_size_limit = 262144000;

-- 2. Clean up previous restrictive policies
drop policy if exists "File share owners can read" on storage.objects;
drop policy if exists "File share owners can upload" on storage.objects;
drop policy if exists "File share owners can update" on storage.objects;
drop policy if exists "File share owners can delete" on storage.objects;
drop policy if exists "File share read" on storage.objects;
drop policy if exists "File share upload" on storage.objects;
drop policy if exists "File share update" on storage.objects;
drop policy if exists "File share delete" on storage.objects;

-- 3. Storage Policies: Allow access to the 'shared-files' bucket
-- (The portfolio website itself gates access behind your hardcoded password).

-- Read/List files
create policy "File share read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'shared-files');

-- Upload files
create policy "File share upload"
  on storage.objects for insert
  to anon, authenticated
  with check (bucket_id = 'shared-files');

-- Update / Rename files
create policy "File share update"
  on storage.objects for update
  to anon, authenticated
  using (bucket_id = 'shared-files')
  with check (bucket_id = 'shared-files');

-- Delete files
create policy "File share delete"
  on storage.objects for delete
  to anon, authenticated
  using (bucket_id = 'shared-files');
