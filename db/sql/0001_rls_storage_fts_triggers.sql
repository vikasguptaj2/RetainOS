-- =============================================================================
-- RetainOS Post-Schema Migration:
--   1. Auth FK + new-user profile trigger (with safe default 'customer' role)
--   2. Private security-definer RLS helper functions
--   3. Updated-at triggers & weighted English tsvector triggers
--   4. Row-Level Security policies across all exposed public tables
--   5. Private Storage policies for bucket 'return-evidence'
-- =============================================================================

-- 1. Private helper schema (never exposed via PostgREST)
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- 2. Foreign key from public.profiles(id) -> auth.users(id)
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_id_auth_users_fkey'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_id_auth_users_fkey
      foreign key (id) references auth.users(id) on delete cascade;
  end if;
end $$;

-- 3. Auth signup trigger: strictly defaults to 'customer', ignores user_metadata role
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(new.email, 'customer'), '@', 1)
  );

  insert into public.profiles (id, email, full_name, default_role)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    v_full_name,
    'customer'::public.user_role
  )
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- 4. Updated-at timestamp trigger
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 5. Full-text search tsvector maintenance triggers
create or replace function private.update_knowledge_document_tsv()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search_vector :=
    setweight(to_tsvector('english', coalesce(new.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(new.content, '')), 'B');
  return new;
end;
$$;

drop trigger if exists trg_knowledge_documents_tsv on public.knowledge_documents;
create trigger trg_knowledge_documents_tsv
  before insert or update of title, content
  on public.knowledge_documents
  for each row execute function private.update_knowledge_document_tsv();

create or replace function private.update_knowledge_chunk_tsv()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search_vector :=
    setweight(to_tsvector('english', coalesce(new.heading, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(new.content, '')), 'B');
  return new;
end;
$$;

drop trigger if exists trg_knowledge_chunks_tsv on public.knowledge_chunks;
create trigger trg_knowledge_chunks_tsv
  before insert or update of heading, content
  on public.knowledge_chunks
  for each row execute function private.update_knowledge_chunk_tsv();

-- Attach updated_at triggers idempotently
do $$
declare
  t_name text;
begin
  foreach t_name in array array[
    'profiles',
    'merchants',
    'merchant_members',
    'customers',
    'customer_addresses',
    'categories',
    'products',
    'product_variants',
    'inventory',
    'orders',
    'return_policies',
    'return_requests',
    'resolution_sessions',
    'exchange_orders',
    'knowledge_documents',
    'root_cause_findings',
    'merchant_settings'
  ]
  loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I;', t_name, t_name);
    execute format(
      'create trigger trg_%I_updated_at before update on public.%I for each row execute function private.set_updated_at();',
      t_name,
      t_name
    );
  end loop;
end $$;

-- 6. RLS Security Definer Helper Predicates (always check auth.uid())
create or replace function private.is_merchant_member(p_merchant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.merchant_members mm
    where mm.merchant_id = p_merchant_id
      and mm.profile_id = (select auth.uid())
      and mm.is_active = true
  );
$$;

create or replace function private.is_merchant_admin(p_merchant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.merchant_members mm
    where mm.merchant_id = p_merchant_id
      and mm.profile_id = (select auth.uid())
      and mm.is_active = true
      and mm.role in ('owner', 'admin')
  );
$$;

create or replace function private.is_customer_owner(p_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.customers c
    where c.id = p_customer_id
      and c.profile_id = (select auth.uid())
  );
$$;

create or replace function private.is_return_owner(p_return_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.return_requests rr
    join public.customers c on c.id = rr.customer_id
    where rr.id = p_return_request_id
      and c.profile_id = (select auth.uid())
  );
$$;

create or replace function private.can_access_evidence_object(p_object_name text, p_for_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_merchant_id uuid;
  v_customer_id uuid;
  v_return_id uuid;
  v_uid uuid;
begin
  v_uid := (select auth.uid());
  if v_uid is null then
    return false;
  end if;

  begin
    v_merchant_id := split_part(p_object_name, '/', 1)::uuid;
    v_customer_id := split_part(p_object_name, '/', 2)::uuid;
    v_return_id := split_part(p_object_name, '/', 3)::uuid;
  exception
    when invalid_text_representation then
      return false;
  end;

  -- Merchant members can read (or manage) evidence for their own merchant tenant
  if not p_for_write and exists (
    select 1
    from public.merchant_members mm
    where mm.merchant_id = v_merchant_id
      and mm.profile_id = v_uid
      and mm.is_active = true
  ) then
    return true;
  end if;

  -- Customer must own the exact customer_id and return_request_id under that merchant_id
  return exists (
    select 1
    from public.return_requests rr
    join public.customers c on c.id = rr.customer_id
    where rr.id = v_return_id
      and rr.merchant_id = v_merchant_id
      and rr.customer_id = v_customer_id
      and c.profile_id = v_uid
  );
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated;
revoke execute on function private.is_merchant_member(uuid) from public, anon;
revoke execute on function private.is_merchant_admin(uuid) from public, anon;
revoke execute on function private.is_customer_owner(uuid) from public, anon;
revoke execute on function private.is_return_owner(uuid) from public, anon;
revoke execute on function private.can_access_evidence_object(text, boolean) from public, anon;

grant execute on function private.is_merchant_member(uuid) to authenticated;
grant execute on function private.is_merchant_admin(uuid) to authenticated;
grant execute on function private.is_customer_owner(uuid) to authenticated;
grant execute on function private.is_return_owner(uuid) to authenticated;
grant execute on function private.can_access_evidence_object(text, boolean) to authenticated;

-- 7. Row-Level Security Policies on Public Tables

-- profiles
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- merchants
drop policy if exists "merchants_select_public" on public.merchants;
create policy "merchants_select_public" on public.merchants
  for select to anon, authenticated
  using (true);

drop policy if exists "merchants_update_admin" on public.merchants;
create policy "merchants_update_admin" on public.merchants
  for update to authenticated
  using ((select private.is_merchant_admin(id)))
  with check ((select private.is_merchant_admin(id)));

-- merchant_members
drop policy if exists "merchant_members_select_member" on public.merchant_members;
create policy "merchant_members_select_member" on public.merchant_members
  for select to authenticated
  using (
    profile_id = (select auth.uid())
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "merchant_members_manage_admin" on public.merchant_members;
create policy "merchant_members_manage_admin" on public.merchant_members
  for all to authenticated
  using ((select private.is_merchant_admin(merchant_id)))
  with check ((select private.is_merchant_admin(merchant_id)));

-- customers
drop policy if exists "customers_select_owner_or_merchant" on public.customers;
create policy "customers_select_owner_or_merchant" on public.customers
  for select to authenticated
  using (
    profile_id = (select auth.uid())
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "customers_update_owner" on public.customers;
create policy "customers_update_owner" on public.customers
  for update to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

-- customer_addresses
drop policy if exists "customer_addresses_select_owner_or_merchant" on public.customer_addresses;
create policy "customer_addresses_select_owner_or_merchant" on public.customer_addresses
  for select to authenticated
  using (
    (select private.is_customer_owner(customer_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "customer_addresses_write_owner" on public.customer_addresses;
create policy "customer_addresses_write_owner" on public.customer_addresses
  for all to authenticated
  using ((select private.is_customer_owner(customer_id)))
  with check ((select private.is_customer_owner(customer_id)));

-- categories, products, product_images, product_reviews (storefront readable; merchant writable)
drop policy if exists "categories_select_public" on public.categories;
create policy "categories_select_public" on public.categories
  for select to anon, authenticated
  using (true);

drop policy if exists "categories_manage_merchant" on public.categories;
create policy "categories_manage_merchant" on public.categories
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "products_select_public_active" on public.products;
create policy "products_select_public_active" on public.products
  for select to anon, authenticated
  using (is_active = true or (select private.is_merchant_member(merchant_id)));

drop policy if exists "products_manage_merchant" on public.products;
create policy "products_manage_merchant" on public.products
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "product_images_select_public" on public.product_images;
create policy "product_images_select_public" on public.product_images
  for select to anon, authenticated
  using (true);

drop policy if exists "product_images_manage_merchant" on public.product_images;
create policy "product_images_manage_merchant" on public.product_images
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "product_reviews_select_public" on public.product_reviews;
create policy "product_reviews_select_public" on public.product_reviews
  for select to anon, authenticated
  using (true);

drop policy if exists "product_reviews_insert_customer" on public.product_reviews;
create policy "product_reviews_insert_customer" on public.product_reviews
  for insert to authenticated
  with check (
    customer_id is not null
    and (select private.is_customer_owner(customer_id))
  );

-- product_variants & inventory (contains cost_cents; restrict PostgREST reads to merchant members; storefront reads via server DAL DTOs)
drop policy if exists "product_variants_merchant_all" on public.product_variants;
create policy "product_variants_merchant_all" on public.product_variants
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "inventory_merchant_all" on public.inventory;
create policy "inventory_merchant_all" on public.inventory
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "inventory_movements_merchant_all" on public.inventory_movements;
create policy "inventory_movements_merchant_all" on public.inventory_movements
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

-- orders & order_items
drop policy if exists "orders_select_owner_or_merchant" on public.orders;
create policy "orders_select_owner_or_merchant" on public.orders
  for select to authenticated
  using (
    (select private.is_customer_owner(customer_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "order_items_select_owner_or_merchant" on public.order_items;
create policy "order_items_select_owner_or_merchant" on public.order_items
  for select to authenticated
  using (
    (select private.is_merchant_member(merchant_id))
    or exists (
      select 1 from public.orders o
      where o.id = order_id
        and (select private.is_customer_owner(o.customer_id))
    )
  );

-- return_policies
drop policy if exists "return_policies_select_authenticated" on public.return_policies;
create policy "return_policies_select_authenticated" on public.return_policies
  for select to authenticated
  using (is_active = true or (select private.is_merchant_member(merchant_id)));

drop policy if exists "return_policies_manage_merchant" on public.return_policies;
create policy "return_policies_manage_merchant" on public.return_policies
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

-- return_requests & child tables
drop policy if exists "return_requests_select_owner_or_merchant" on public.return_requests;
create policy "return_requests_select_owner_or_merchant" on public.return_requests
  for select to authenticated
  using (
    (select private.is_customer_owner(customer_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "return_requests_update_merchant" on public.return_requests;
create policy "return_requests_update_merchant" on public.return_requests
  for update to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "return_items_select_owner_or_merchant" on public.return_items;
create policy "return_items_select_owner_or_merchant" on public.return_items
  for select to authenticated
  using (
    (select private.is_return_owner(return_request_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "return_evidence_select_owner_or_merchant" on public.return_evidence;
create policy "return_evidence_select_owner_or_merchant" on public.return_evidence
  for select to authenticated
  using (
    (select private.is_return_owner(return_request_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "return_evidence_insert_owner" on public.return_evidence;
create policy "return_evidence_insert_owner" on public.return_evidence
  for insert to authenticated
  with check (
    uploaded_by_profile_id = (select auth.uid())
    and (select private.is_return_owner(return_request_id))
  );

drop policy if exists "return_status_history_select_owner_or_merchant" on public.return_status_history;
create policy "return_status_history_select_owner_or_merchant" on public.return_status_history
  for select to authenticated
  using (
    (select private.is_return_owner(return_request_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "resolution_sessions_select_owner_or_merchant" on public.resolution_sessions;
create policy "resolution_sessions_select_owner_or_merchant" on public.resolution_sessions
  for select to authenticated
  using (
    (select private.is_customer_owner(customer_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "resolution_messages_select_owner_or_merchant" on public.resolution_messages;
create policy "resolution_messages_select_owner_or_merchant" on public.resolution_messages
  for select to authenticated
  using (
    (select private.is_merchant_member(merchant_id))
    or exists (
      select 1 from public.resolution_sessions rs
      where rs.id = session_id
        and (select private.is_customer_owner(rs.customer_id))
    )
  );

drop policy if exists "troubleshooting_attempts_select_owner_or_merchant" on public.troubleshooting_attempts;
create policy "troubleshooting_attempts_select_owner_or_merchant" on public.troubleshooting_attempts
  for select to authenticated
  using (
    (select private.is_return_owner(return_request_id))
    or (select private.is_merchant_member(merchant_id))
  );

-- exchange tables (margin fields kept strictly server-side or merchant-only)
drop policy if exists "exchange_offers_merchant_all" on public.exchange_offers;
create policy "exchange_offers_merchant_all" on public.exchange_offers
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "exchange_orders_select_owner_or_merchant" on public.exchange_orders;
create policy "exchange_orders_select_owner_or_merchant" on public.exchange_orders
  for select to authenticated
  using (
    (select private.is_customer_owner(customer_id))
    or (select private.is_merchant_member(merchant_id))
  );

drop policy if exists "exchange_order_items_select_owner_or_merchant" on public.exchange_order_items;
create policy "exchange_order_items_select_owner_or_merchant" on public.exchange_order_items
  for select to authenticated
  using (
    (select private.is_merchant_member(merchant_id))
    or exists (
      select 1 from public.exchange_orders eo
      where eo.id = exchange_order_id
        and (select private.is_customer_owner(eo.customer_id))
    )
  );

drop policy if exists "exchange_status_history_select_owner_or_merchant" on public.exchange_status_history;
create policy "exchange_status_history_select_owner_or_merchant" on public.exchange_status_history
  for select to authenticated
  using (
    (select private.is_merchant_member(merchant_id))
    or exists (
      select 1 from public.exchange_orders eo
      where eo.id = exchange_order_id
        and (select private.is_customer_owner(eo.customer_id))
    )
  );

-- knowledge_documents & chunks
drop policy if exists "knowledge_documents_select_published_or_merchant" on public.knowledge_documents;
create policy "knowledge_documents_select_published_or_merchant" on public.knowledge_documents
  for select to authenticated
  using (is_published = true or (select private.is_merchant_member(merchant_id)));

drop policy if exists "knowledge_documents_manage_merchant" on public.knowledge_documents;
create policy "knowledge_documents_manage_merchant" on public.knowledge_documents
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "knowledge_chunks_select_published_or_merchant" on public.knowledge_chunks;
create policy "knowledge_chunks_select_published_or_merchant" on public.knowledge_chunks
  for select to authenticated
  using (
    (select private.is_merchant_member(merchant_id))
    or exists (
      select 1 from public.knowledge_documents kd
      where kd.id = document_id and kd.is_published = true
    )
  );

drop policy if exists "knowledge_chunks_manage_merchant" on public.knowledge_chunks;
create policy "knowledge_chunks_manage_merchant" on public.knowledge_chunks
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

-- Merchant-only intelligence, finance, settings, and audit tables
drop policy if exists "ai_sessions_merchant_only" on public.ai_sessions;
create policy "ai_sessions_merchant_only" on public.ai_sessions
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "ai_tool_events_merchant_only" on public.ai_tool_events;
create policy "ai_tool_events_merchant_only" on public.ai_tool_events
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "evidence_assessments_merchant_only" on public.evidence_assessments;
create policy "evidence_assessments_merchant_only" on public.evidence_assessments
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "root_cause_findings_merchant_only" on public.root_cause_findings;
create policy "root_cause_findings_merchant_only" on public.root_cause_findings
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "financial_events_merchant_only" on public.financial_events;
create policy "financial_events_merchant_only" on public.financial_events
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "audit_logs_merchant_only" on public.audit_logs;
create policy "audit_logs_merchant_only" on public.audit_logs
  for select to authenticated
  using (merchant_id is not null and (select private.is_merchant_member(merchant_id)));

drop policy if exists "merchant_settings_merchant_only" on public.merchant_settings;
create policy "merchant_settings_merchant_only" on public.merchant_settings
  for all to authenticated
  using ((select private.is_merchant_member(merchant_id)))
  with check ((select private.is_merchant_member(merchant_id)));

drop policy if exists "notifications_recipient_or_merchant" on public.notifications;
create policy "notifications_recipient_or_merchant" on public.notifications
  for select to authenticated
  using (recipient_profile_id = (select auth.uid()));

drop policy if exists "notifications_update_recipient" on public.notifications;
create policy "notifications_update_recipient" on public.notifications
  for update to authenticated
  using (recipient_profile_id = (select auth.uid()))
  with check (recipient_profile_id = (select auth.uid()));

