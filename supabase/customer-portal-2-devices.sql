-- Run after customer-portal.sql. One record per (phone device, phone number):
-- records are never overwritten, and every new device needs the owner's approval.
alter table public.customer_accounts drop constraint if exists customer_accounts_user_id_key;
create unique index if not exists customer_accounts_device_phone_uidx on public.customer_accounts(user_id, phone_norm);

create or replace function public.portal_register(p_name text, p_phone text) returns void
language plpgsql security definer set search_path to 'public' as $f$
declare norm text := regexp_replace(regexp_replace(coalesce(p_phone,''),'\D','','g'),'^234','0');
        known boolean;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if char_length(norm) < 10 or char_length(norm) > 15 then raise exception 'Enter a valid phone number'; end if;
  if exists (select 1 from customer_accounts where user_id = auth.uid() and phone_norm = norm) then return; end if;
  if (select count(*) from customer_accounts where user_id = auth.uid()) >= 5 then
    raise exception 'This phone already has 5 accounts. Please contact us.'; end if;
  known := exists (select 1 from customer_accounts where phone_norm = norm and status = 'approved');
  insert into customer_accounts (user_id, full_name, phone) values (auth.uid(), btrim(p_name), btrim(p_phone));
  insert into notifications (audience, type, title, body, link)
  values ('owner','customer', case when known then 'Customer on a new phone' else 'Customer waiting for approval' end,
          btrim(p_name) || ' (' || btrim(p_phone) || ')', '#/online');
end $f$;

-- Accounts saved on this device (name and last 4 digits only)
create or replace function public.portal_devices() returns jsonb
language sql stable security definer set search_path to 'public' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('full_name', full_name, 'last4', right(phone_norm,4), 'status', status)
         order by created_at), '[]'::jsonb) from customer_accounts where user_id = auth.uid();
$f$;

drop function if exists public.portal_data();
create or replace function public.portal_data(p_phone text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $f$
declare a public.customer_accounts; cid uuid;
        norm text := nullif(regexp_replace(regexp_replace(coalesce(p_phone,''),'\D','','g'),'^234','0'),'');
begin
  select * into a from customer_accounts where user_id = auth.uid() and (norm is null or phone_norm = norm)
    order by (status = 'rejected'), created_at desc limit 1;
  if not found then return jsonb_build_object('account', null); end if;
  if a.status = 'approved' then cid := a.customer_id; end if;
  return jsonb_build_object(
    'account', jsonb_build_object('full_name', a.full_name, 'phone', a.phone, 'phone_norm', a.phone_norm, 'status', a.status,
        'code', upper(substr(replace(a.id::text,'-',''),1,4))),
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

drop function if exists public.portal_order(uuid,text,text,text,int,date,text[]);
create or replace function public.portal_order(p_style_id uuid, p_style_title text, p_details text, p_color text,
  p_quantity int, p_needed_by date, p_images text[], p_phone text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $f$
declare a public.customer_accounts; new_id uuid;
        norm text := nullif(regexp_replace(regexp_replace(coalesce(p_phone,''),'\D','','g'),'^234','0'),'');
begin
  select * into a from customer_accounts where user_id = auth.uid() and (norm is null or phone_norm = norm)
    order by (status = 'rejected'), created_at desc limit 1 for update;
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

-- Approving a second device re-uses the customer's existing record
create or replace function public.decide_customer_account(p_id uuid, p_approve boolean, p_customer_id uuid default null) returns void
language plpgsql security definer set search_path to 'public' as $f$
declare a public.customer_accounts; cid uuid := p_customer_id;
begin
  if not public.is_owner() then raise exception 'Only the owner can approve customers'; end if;
  select * into a from customer_accounts where id = p_id for update;
  if not found then raise exception 'Request not found'; end if;
  if p_approve then
    if cid is null then
      select id into cid from customers where phone_norm = a.phone_norm and deleted_at is null limit 1;
    end if;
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

revoke execute on function public.portal_register(text,text), public.portal_devices(), public.portal_data(text),
  public.portal_order(uuid,text,text,text,int,date,text[],text), public.decide_customer_account(uuid,boolean,uuid) from public, anon;
grant execute on function public.portal_register(text,text), public.portal_devices(), public.portal_data(text),
  public.portal_order(uuid,text,text,text,int,date,text[],text), public.decide_customer_account(uuid,boolean,uuid) to authenticated;
