-- NO JAMUS COLLECTION: customer portal (additive; safe to run once or again)

-- 1. Customers who sign in anonymously must NOT become staff accounts
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path to 'public' as $f$
declare first_user boolean;
begin
  if coalesce(new.is_anonymous, false) then return new; end if;
  select not exists (select 1 from public.profiles where role = 'owner') into first_user;
  insert into public.profiles (id, full_name, email, role, is_active)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email,
          case when first_user then 'owner' else 'staff' end, first_user);
  if not first_user then insert into public.staff_permissions (user_id) values (new.id); end if;
  return new;
end $f$;

-- 2. Tables
create table if not exists public.customer_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 80),
  phone text not null check (char_length(phone) <= 20),
  phone_norm text generated always as (regexp_replace(regexp_replace(phone,'\D','','g'),'^234','0')) stored,
  customer_id uuid references public.customers(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);
create table if not exists public.order_requests (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.customer_accounts(id) on delete cascade,
  style_id uuid references public.styles(id),
  style_title text not null check (char_length(btrim(style_title)) between 2 and 80),
  details text check (char_length(details) <= 800),
  fabric_color text check (char_length(fabric_color) <= 60),
  quantity int not null default 1 check (quantity between 1 and 50),
  needed_by date,
  images text[] not null default '{}' check (cardinality(images) <= 3),
  status text not null default 'pending' check (status in ('pending','accepted','rejected','cancelled')),
  reject_reason text check (char_length(reject_reason) <= 300),
  order_id uuid references public.orders(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);
create index if not exists order_requests_account_idx on public.order_requests(account_id);
create index if not exists customer_accounts_customer_idx on public.customer_accounts(customer_id);

-- Staff may read; all changes go through the functions below
alter table public.customer_accounts enable row level security;
alter table public.order_requests enable row level security;
revoke all on public.customer_accounts, public.order_requests from anon, authenticated;
grant select on public.customer_accounts, public.order_requests to authenticated;
drop policy if exists ca_staff_read on public.customer_accounts;
create policy ca_staff_read on public.customer_accounts for select to authenticated
  using (public.has_perm('view_customers') or public.has_perm('create_orders'));
drop policy if exists or_staff_read on public.order_requests;
create policy or_staff_read on public.order_requests for select to authenticated
  using (public.has_perm('view_orders'));

-- 3. Private bucket for the style photos customers upload
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nojamus-requests','nojamus-requests',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
drop policy if exists nj_req_insert on storage.objects;
create policy nj_req_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'nojamus-requests' and (storage.foldername(name))[1] = auth.uid()::text
  and exists (select 1 from public.customer_accounts a where a.user_id = auth.uid() and a.status <> 'rejected'));
drop policy if exists nj_req_select on storage.objects;
create policy nj_req_select on storage.objects for select to authenticated using (
  bucket_id = 'nojamus-requests'
  and ((storage.foldername(name))[1] = auth.uid()::text or public.has_perm('view_orders')));

-- 4. Customer functions
create or replace function public.portal_register(p_name text, p_phone text) returns void
language plpgsql security definer set search_path to 'public' as $f$
declare norm text := regexp_replace(regexp_replace(coalesce(p_phone,''),'\D','','g'),'^234','0');
        a public.customer_accounts;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if char_length(norm) < 10 or char_length(norm) > 15 then raise exception 'Enter a valid phone number'; end if;
  select * into a from customer_accounts where user_id = auth.uid();
  if not found then
    insert into customer_accounts (user_id, full_name, phone) values (auth.uid(), btrim(p_name), btrim(p_phone));
  elsif a.phone_norm = norm then return;
  else  -- a different number always needs a new approval
    update customer_accounts set full_name = btrim(p_name), phone = btrim(p_phone), status = 'pending',
      customer_id = null, decided_at = null, decided_by = null where id = a.id;
  end if;
  insert into notifications (audience, type, title, body, link)
  values ('owner','customer','Customer waiting for approval', btrim(p_name) || ' (' || btrim(p_phone) || ')', '#/online');
end $f$;

create or replace function public.portal_data() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $f$
declare a public.customer_accounts; cid uuid;
begin
  select * into a from customer_accounts where user_id = auth.uid();
  if not found then return jsonb_build_object('account', null); end if;
  if a.status = 'approved' then cid := a.customer_id; end if;
  return jsonb_build_object(
    'account', jsonb_build_object('full_name', a.full_name, 'phone', a.phone, 'phone_norm', a.phone_norm, 'status', a.status),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'style_title', r.style_title, 'status', r.status,
        'reject_reason', r.reject_reason, 'created_at', r.created_at) order by r.created_at desc)
      from order_requests r join customer_accounts x on x.id = r.account_id
      where x.id = a.id or (cid is not null and x.customer_id = cid)), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('order_number', o.order_number, 'style_name', o.style_name,
        'status', o.status, 'expected_delivery', o.expected_delivery) order by o.created_at desc)
      from orders o where o.customer_id = cid and o.deleted_at is null), '[]'::jsonb),
    'measurements', coalesce((select jsonb_agg(jsonb_build_object('taken_on', s.taken_on, 'unit', s.unit,
        'values', (select coalesce(jsonb_agg(jsonb_build_object('label', v.label, 'value', v.value) order by v.created_at, v.label), '[]'::jsonb)
                   from measurement_values v where v.session_id = s.id)) order by s.taken_on desc, s.created_at desc)
      from measurement_sessions s where s.customer_id = cid), '[]'::jsonb));
end $f$;

create or replace function public.portal_order(p_style_id uuid, p_style_title text, p_details text, p_color text,
  p_quantity int, p_needed_by date, p_images text[]) returns uuid
language plpgsql security definer set search_path to 'public' as $f$
declare a public.customer_accounts; new_id uuid;
begin
  select * into a from customer_accounts where user_id = auth.uid() for update;
  if not found or a.status = 'rejected' then raise exception 'Please register first'; end if;
  if (select count(*) from order_requests where account_id = a.id and status = 'pending') >= 5 then
    raise exception 'You already have 5 orders waiting for a reply'; end if;
  if exists (select 1 from unnest(coalesce(p_images,'{}')) i where i is null or i not like auth.uid()::text || '/%') then
    raise exception 'Invalid photo'; end if;
  insert into order_requests (account_id, style_id, style_title, details, fabric_color, quantity, needed_by, images)
  values (a.id, p_style_id, btrim(p_style_title), nullif(btrim(p_details),''), nullif(btrim(p_color),''),
          coalesce(p_quantity,1), p_needed_by, coalesce(p_images,'{}')) returning id into new_id;
  insert into notifications (audience, type, title, body, link)
  values ('all','order','New online order request', a.full_name || ' wants ' || btrim(p_style_title), '#/online');
  return new_id;
end $f$;

create or replace function public.portal_cancel(p_id uuid) returns void
language sql security definer set search_path to 'public' as $f$
  update order_requests r set status = 'cancelled', decided_at = now()
  from customer_accounts a
  where r.id = p_id and r.account_id = a.id and a.user_id = auth.uid() and r.status = 'pending';
$f$;

-- 5. Staff functions
create or replace function public.decide_customer_account(p_id uuid, p_approve boolean, p_customer_id uuid default null) returns void
language plpgsql security definer set search_path to 'public' as $f$
declare a public.customer_accounts; cid uuid := p_customer_id;
begin
  if not public.is_owner() then raise exception 'Only the owner can approve customers'; end if;
  select * into a from customer_accounts where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if p_approve then
    if cid is null then
      insert into customers (customer_code, full_name, phone, whatsapp, notes)
      values ('NJC-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6)), a.full_name, a.phone, a.phone, 'Registered online')
      returning id into cid;
    elsif not exists (select 1 from customers c where c.id = cid and c.deleted_at is null and c.phone_norm = a.phone_norm) then
      raise exception 'That customer has a different phone number';
    end if;
    update customer_accounts set status = 'approved', customer_id = cid, decided_at = now(), decided_by = auth.uid() where id = p_id;
  else
    update customer_accounts set status = 'rejected', customer_id = null, decided_at = now(), decided_by = auth.uid() where id = p_id;
  end if;
end $f$;

drop function if exists public.decide_order_request(uuid,boolean,text);
create or replace function public.decide_order_request(p_id uuid, p_accept boolean, p_reason text default null, p_delivery date default null) returns uuid
language plpgsql security definer set search_path to 'public' as $f$
declare r public.order_requests; a public.customer_accounts; oid uuid;
begin
  if not public.has_perm('create_orders') then raise exception 'You do not have permission to decide orders'; end if;
  select * into r from order_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception 'This request was already handled'; end if;
  if p_accept then
    select * into a from customer_accounts where id = r.account_id;
    if a.status <> 'approved' then raise exception 'Approve this customer first'; end if;
    if p_delivery is null then raise exception 'Choose a delivery date'; end if;
    insert into orders (order_number, customer_id, style_name, description, fabric_color, quantity, expected_delivery, status)
    values ('NJ-' || to_char(now() at time zone 'Africa/Lagos','YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,5)),
            a.customer_id, r.style_title, r.details, r.fabric_color, r.quantity, p_delivery, 'confirmed')
    returning id into oid;
    update order_requests set status = 'accepted', order_id = oid, decided_at = now(), decided_by = auth.uid() where id = p_id;
  else
    update order_requests set status = 'rejected', reject_reason = nullif(btrim(p_reason),''), decided_at = now(), decided_by = auth.uid() where id = p_id;
  end if;
  return oid;
end $f$;

revoke execute on function public.portal_register(text,text), public.portal_data(),
  public.portal_order(uuid,text,text,text,int,date,text[]), public.portal_cancel(uuid),
  public.decide_customer_account(uuid,boolean,uuid), public.decide_order_request(uuid,boolean,text,date) from public, anon;
grant execute on function public.portal_register(text,text), public.portal_data(),
  public.portal_order(uuid,text,text,text,int,date,text[]), public.portal_cancel(uuid),
  public.decide_customer_account(uuid,boolean,uuid), public.decide_order_request(uuid,boolean,text,date) to authenticated;
