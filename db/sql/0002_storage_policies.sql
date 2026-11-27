-- =============================================================================
-- RetainOS Storage Bucket Policies ('return-evidence')
-- Note: storage.objects is owned by supabase_storage_admin, so apply via
-- Supabase SQL Editor (or storage-admin privileged connection) rather than
-- the standard postgres migration role if ownership restricts CREATE POLICY.
-- =============================================================================

drop policy if exists "return_evidence_bucket_select" on storage.objects;
create policy "return_evidence_bucket_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'return-evidence'
    and (select private.can_access_evidence_object(name, false))
  );

drop policy if exists "return_evidence_bucket_insert" on storage.objects;
create policy "return_evidence_bucket_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'return-evidence'
    and (select private.can_access_evidence_object(name, true))
  );

drop policy if exists "return_evidence_bucket_delete" on storage.objects;
create policy "return_evidence_bucket_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'return-evidence'
    and (select private.can_access_evidence_object(name, false))
  );
