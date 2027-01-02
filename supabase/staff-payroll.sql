-- Staff Payroll & Work Earnings. Additive only: new tables, one new notifications column, one new private bucket.
-- Money is only ever written by the functions below; the app has no direct insert/update/delete on money tables.

create table public.pay_config (
  id int primary key default 1 check (id = 1),
  weekly_day int not null default 6 check (weekly_day between 0 and 6),      -- 0 = Sunday
  monthly_day int not null default 28 check (monthly_day between 1 and 31),
  daily_offset int not null default 0 check (daily_offset in (0, 1))          -- 0 = same day, 1 = next day
);
insert into public.pay_config (id) values (1);

create sequence public.pay_staff_seq;
create sequence public.pay_work_seq;
create sequence public.pay_payment_seq;

create table public.pay_profiles (
  staff_id uuid primary key references public.profiles(id) on delete cascade,
  staff_code text not null unique default 'NJS-' || lpad(nextval('public.pay_staff_seq')::text, 4, '0'),
  role_title text check (char_length(role_title) <= 80),
  frequency text not null default 'weekly' check (frequency in ('daily','weekly','monthly')),
  requested_frequency text check (requested_frequency in ('daily','weekly','monthly')),
  updated_at timestamptz not null default now()
);

create table public.pay_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  grp text not null default 'Other work' check (char_length(grp) <= 40),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index pay_categories_name on public.pay_categories (lower(name)) where active;

create table public.pay_rates (
  staff_id uuid not null references public.profiles(id) on delete cascade,
  category_id uuid not null references public.pay_categories(id) on delete cascade,
  rate numeric(12,2) not null check (rate > 0 and rate <= 10000000),
  updated_at timestamptz not null default now(),
  primary key (staff_id, category_id)
);

create table public.pay_submissions (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default 'WK-' || lpad(nextval('public.pay_work_seq')::text, 5, '0'),
  client_id uuid not null unique,
  staff_id uuid not null references public.profiles(id),
  category_id uuid references public.pay_categories(id),
  category_name text not null,
  description text not null check (char_length(description) between 2 and 500),
  order_ref text check (char_length(order_ref) <= 80),
  quantity int not null check (quantity between 1 and 1000),
  done_on date not null,
  notes text check (char_length(notes) <= 500),
  photo_path text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','correction')),
  feedback text check (char_length(feedback) <= 500),
  approved_amount numeric(12,2),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index pay_submissions_staff on public.pay_submissions (staff_id, created_at desc);
create index pay_submissions_status on public.pay_submissions (status);

-- Approved earnings, bonuses and deductions: the permanent financial record.
create table public.pay_earnings (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id),
  submission_id uuid unique references public.pay_submissions(id),
  request_id uuid unique,
  kind text not null check (kind in ('work','bonus','deduction')),
  category_id uuid references public.pay_categories(id),
  description text not null,
  category_name text,
  amount numeric(12,2) not null,
  earned_on date not null,
  due_on date not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check ((kind = 'deduction' and amount < 0) or (kind <> 'deduction' and amount > 0))
);
create index pay_earnings_staff on public.pay_earnings (staff_id, due_on);

create table public.pay_payments (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default 'PAY-' || lpad(nextval('public.pay_payment_seq')::text, 5, '0'),
  request_id uuid not null unique,
  staff_id uuid not null references public.profiles(id),
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('bank','cash','other')),
  txn_ref text check (char_length(txn_ref) <= 80),
  notes text check (char_length(notes) <= 300),
  paid_on date not null,
  balance_after numeric(12,2) not null,
  status text not null default 'paid' check (status in ('paid','reversed')),
  reversed_reason text,
  reversed_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index pay_payments_staff on public.pay_payments (staff_id, paid_on desc);
create unique index pay_payments_txn on public.pay_payments (lower(txn_ref)) where txn_ref is not null and status = 'paid';

-- Which payment (or deduction) settled which earning.
create table public.pay_allocations (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id),
  earning_id uuid not null references public.pay_earnings(id),
  payment_id uuid references public.pay_payments(id),
  deduction_id uuid references public.pay_earnings(id),
  amount numeric(12,2) not null check (amount > 0),
  check ((payment_id is null) <> (deduction_id is null))
);
create index pay_allocations_earning on public.pay_allocations (earning_id);
create index pay_allocations_staff on public.pay_allocations (staff_id);

create table public.pay_history (
  id bigint generated always as identity primary key,
  staff_id uuid references public.profiles(id) on delete set null,
  submission_id uuid references public.pay_submissions(id),
  payment_id uuid references public.pay_payments(id),
  action text not null,
  detail text,
  actor uuid,
  actor_name text,
  at timestamptz not null default now()
);
create index pay_history_staff on public.pay_history (staff_id, at desc);

-- notifications to one person
alter table public.notifications add column recipient uuid references public.profiles(id) on delete cascade;
alter table public.notifications drop constraint notifications_audience_check;
alter table public.notifications add constraint notifications_audience_check check (audience in ('all','finance','owner','user'));
alter policy notif_select on public.notifications using (public.is_active_user() and (
  audience = 'all' or (audience = 'finance' and public.has_perm('view_payments')) or (audience = 'owner' and public.is_owner()) or (audience = 'user' and recipient = auth.uid())));

-- ---------- helpers (not callable from the app) ----------
create function public.pay_today() returns date language sql stable set search_path = public as $$ select (now() at time zone 'Africa/Lagos')::date $$;

create function public.pay_due(freq text, d date) returns date language plpgsql stable security definer set search_path = public as $$
declare c public.pay_config; m date; cand date;
begin
  select * into c from pay_config where id = 1;
  if freq = 'daily' then return d + c.daily_offset; end if;
  if freq = 'weekly' then return d + ((c.weekly_day - extract(dow from d)::int + 7) % 7); end if;
  m := date_trunc('month', d)::date;
  cand := m + (least(c.monthly_day, extract(day from (m + interval '1 month - 1 day'))::int) - 1);
  if cand < d then
    m := (m + interval '1 month')::date;
    cand := m + (least(c.monthly_day, extract(day from (m + interval '1 month - 1 day'))::int) - 1);
  end if;
  return cand;
end $$;

create function public.pay_money(n numeric) returns text language sql immutable set search_path = public as $$
  select '₦' || case when n = trunc(n) then to_char(n, 'FM999,999,999,990') else to_char(n, 'FM999,999,999,990.00') end $$;

create function public.pay_notify(p_to uuid, p_title text, p_body text, p_link text) returns void language sql security definer set search_path = public as $$
  insert into notifications (id, audience, type, title, body, link, created_by, recipient)
  values (gen_random_uuid(), case when p_to is null then 'owner' else 'user' end, 'payroll', p_title, p_body, p_link, auth.uid(), p_to) $$;

create function public.pay_log(p_staff uuid, p_sub uuid, p_pay uuid, p_action text, p_detail text) returns void language sql security definer set search_path = public as $$
  insert into pay_history (staff_id, submission_id, payment_id, action, detail, actor, actor_name)
  values (p_staff, p_sub, p_pay, p_action, p_detail, auth.uid(), (select full_name from profiles where id = auth.uid())) $$;

create function public.pay_outstanding(p_staff uuid) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select sum(amount) from pay_earnings where staff_id = p_staff), 0)
       - coalesce((select sum(amount) from pay_payments where staff_id = p_staff and status = 'paid'), 0) $$;

-- Apply an amount to the oldest unpaid earnings.
create function public.pay_allocate(p_staff uuid, p_amount numeric, p_payment uuid, p_deduction uuid) returns void language plpgsql security definer set search_path = public as $$
declare e record; left_ numeric := p_amount; take numeric;
begin
  for e in select x.id, x.amount - coalesce((select sum(a.amount) from pay_allocations a where a.earning_id = x.id), 0) as open
           from pay_earnings x where x.staff_id = p_staff and x.amount > 0 order by x.due_on, x.created_at, x.id loop
    exit when left_ <= 0;
    continue when e.open <= 0;
    take := least(e.open, left_);
    insert into pay_allocations (staff_id, earning_id, payment_id, deduction_id, amount) values (p_staff, e.id, p_payment, p_deduction, take);
    left_ := left_ - take;
  end loop;
  if left_ > 0 then raise exception 'Amount is more than the outstanding balance'; end if;
end $$;

create function public.pay_redate(p_staff uuid) returns void language sql security definer set search_path = public as $$
  update pay_earnings e set due_on = pay_due(p.frequency, e.earned_on) from pay_profiles p
  where p.staff_id = e.staff_id and (p_staff is null or e.staff_id = p_staff) and e.amount > 0
    and e.amount > coalesce((select sum(a.amount) from pay_allocations a where a.earning_id = e.id), 0) $$;

create function public.pay_need_owner() returns void language plpgsql stable security definer set search_path = public as $$
begin if not is_owner() then raise exception 'Only the owner can do this'; end if; end $$;

-- ---------- actions ----------
create function public.pay_submit(p_id uuid, p_client uuid, p_category uuid, p_description text, p_order_ref text, p_quantity int, p_done_on date, p_notes text, p_photo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me profiles; cat pay_categories; s pay_submissions; new_id uuid;
begin
  select * into me from profiles where id = auth.uid() and is_active and role = 'staff';
  if me.id is null then raise exception 'Only an active staff account can submit work'; end if;
  select * into cat from pay_categories where id = p_category and active;
  if cat.id is null then raise exception 'Choose a work category'; end if;
  if char_length(btrim(coalesce(p_description, ''))) < 2 then raise exception 'Describe the work you did'; end if;
  if p_quantity is null or p_quantity not between 1 and 1000 then raise exception 'Quantity must be between 1 and 1000'; end if;
  if p_done_on is null or p_done_on > pay_today() then raise exception 'The completion date cannot be in the future'; end if;
  if p_photo is not null and p_photo not like auth.uid()::text || '/%' then raise exception 'That photo cannot be used'; end if;
  if p_id is null then
    select id into new_id from pay_submissions where client_id = p_client and staff_id = me.id;
    if new_id is not null then return new_id; end if;   -- same form sent twice
    insert into pay_submissions (client_id, staff_id, category_id, category_name, description, order_ref, quantity, done_on, notes, photo_path)
    values (p_client, me.id, cat.id, cat.name, btrim(p_description), nullif(btrim(p_order_ref), ''), p_quantity, p_done_on, nullif(btrim(p_notes), ''), p_photo)
    returning * into s;
    perform pay_log(me.id, s.id, null, 'submitted', s.ref || ': ' || cat.name || ' x' || p_quantity);
    perform pay_notify(null, 'Work to assess', me.full_name || ' submitted ' || cat.name || ' x' || p_quantity || ' (' || s.ref || ')', '#/payroll/work/' || s.id);
  else
    select * into s from pay_submissions where id = p_id and staff_id = me.id for update;
    if s.id is null then raise exception 'Submission not found'; end if;
    if s.status not in ('correction','rejected') then raise exception 'Only returned or rejected work can be sent again'; end if;
    update pay_submissions set category_id = cat.id, category_name = cat.name, description = btrim(p_description), order_ref = nullif(btrim(p_order_ref), ''),
      quantity = p_quantity, done_on = p_done_on, notes = nullif(btrim(p_notes), ''), photo_path = coalesce(p_photo, photo_path), status = 'pending', submitted_at = now()
      where id = s.id;
    perform pay_log(me.id, s.id, null, 'resubmitted', s.ref);
    perform pay_notify(null, 'Corrected work sent again', me.full_name || ' resubmitted ' || cat.name || ' (' || s.ref || ')', '#/payroll/work/' || s.id);
  end if;
  return s.id;
end $$;

create function public.pay_review(p_id uuid, p_action text, p_amount numeric, p_feedback text) returns void language plpgsql security definer set search_path = public as $$
declare s pay_submissions; freq text; fb text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  perform pay_need_owner();
  select * into s from pay_submissions where id = p_id for update;
  if s.id is null then raise exception 'Submission not found'; end if;
  if s.status <> 'pending' then raise exception 'This work has already been assessed'; end if;
  if p_action = 'approve' then
    p_amount := round(p_amount, 2);
    if p_amount is null or p_amount <= 0 or p_amount > 10000000 then raise exception 'Enter the amount to pay'; end if;
    select coalesce((select frequency from pay_profiles where staff_id = s.staff_id), 'weekly') into freq;
    update pay_submissions set status = 'approved', approved_amount = p_amount, feedback = fb, reviewed_by = auth.uid(), reviewed_at = now() where id = s.id;
    insert into pay_earnings (staff_id, submission_id, kind, category_id, category_name, description, amount, earned_on, due_on, created_by)
    values (s.staff_id, s.id, 'work', s.category_id, s.category_name, s.description, p_amount, pay_today(), pay_due(freq, pay_today()), auth.uid());
    perform pay_log(s.staff_id, s.id, null, 'approved', s.ref || ': ' || pay_money(p_amount) || coalesce('. ' || fb, ''));
    perform pay_notify(s.staff_id, 'Work approved', 'Your ' || lower(s.category_name) || ' submission has been approved. ' || pay_money(p_amount) || ' has been added to your outstanding earnings.', '#/mypay/work/' || s.id);
  elsif p_action in ('reject','correction') then
    if fb is null then raise exception 'Give a reason so the staff member knows what to do'; end if;
    update pay_submissions set status = case p_action when 'reject' then 'rejected' else 'correction' end, feedback = fb, reviewed_by = auth.uid(), reviewed_at = now() where id = s.id;
    perform pay_log(s.staff_id, s.id, null, case p_action when 'reject' then 'rejected' else 'correction requested' end, s.ref || ': ' || fb);
    perform pay_notify(s.staff_id, case p_action when 'reject' then 'Work rejected' else 'Correction needed' end, s.ref || ' (' || s.category_name || '): ' || fb, '#/mypay/work/' || s.id);
  else raise exception 'Unknown action';
  end if;
end $$;

create function public.pay_adjust(p_staff uuid, p_kind text, p_amount numeric, p_reason text, p_request uuid) returns void language plpgsql security definer set search_path = public as $$
declare freq text; e_id uuid; why text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform pay_need_owner();
  perform pg_advisory_xact_lock(hashtext(p_staff::text));
  if exists (select 1 from pay_earnings where request_id = p_request) then return; end if;
  if not exists (select 1 from profiles where id = p_staff and role = 'staff') then raise exception 'Staff member not found'; end if;
  p_amount := round(p_amount, 2);
  if p_kind not in ('bonus','deduction') or p_amount is null or p_amount <= 0 or p_amount > 10000000 then raise exception 'Enter an amount above zero'; end if;
  if why is null then raise exception 'Write the reason'; end if;
  if p_kind = 'deduction' and p_amount > pay_outstanding(p_staff) then raise exception 'A deduction cannot be more than the outstanding balance'; end if;
  select coalesce((select frequency from pay_profiles where staff_id = p_staff), 'weekly') into freq;
  insert into pay_earnings (staff_id, request_id, kind, description, category_name, amount, earned_on, due_on, created_by)
  values (p_staff, p_request, p_kind, why, initcap(p_kind), case p_kind when 'bonus' then p_amount else -p_amount end, pay_today(), pay_due(freq, pay_today()), auth.uid()) returning id into e_id;
  if p_kind = 'deduction' then perform pay_allocate(p_staff, p_amount, null, e_id); end if;
  perform pay_log(p_staff, null, null, p_kind, pay_money(p_amount) || ': ' || why);
  perform pay_notify(p_staff, case p_kind when 'bonus' then 'Bonus added' else 'Deduction recorded' end, pay_money(p_amount) || ': ' || why, '#/mypay');
end $$;

create function public.pay_record_payment(p_staff uuid, p_amount numeric, p_method text, p_txn text, p_notes text, p_paid_on date, p_request uuid, p_expected numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare owed numeric; p pay_payments;
begin
  perform pay_need_owner();
  perform pg_advisory_xact_lock(hashtext(p_staff::text));        -- one payment at a time per person
  select * into p from pay_payments where request_id = p_request;
  if p.id is not null then return p.id; end if;                   -- same confirmation sent twice
  owed := pay_outstanding(p_staff);
  p_amount := round(p_amount, 2);
  if p_expected is distinct from owed then raise exception 'The balance changed since you opened this screen. Check it and try again.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount you are paying'; end if;
  if p_amount > owed then raise exception 'You cannot pay more than the outstanding %', pay_money(owed); end if;
  if p_method not in ('bank','cash','other') then raise exception 'Choose a payment method'; end if;
  if p_paid_on is null or p_paid_on > pay_today() then raise exception 'The payment date cannot be in the future'; end if;
  if nullif(btrim(p_txn), '') is not null and exists (select 1 from pay_payments where lower(txn_ref) = lower(btrim(p_txn)) and status = 'paid') then
    raise exception 'A payment with this transaction reference is already recorded'; end if;
  insert into pay_payments (request_id, staff_id, amount, method, txn_ref, notes, paid_on, balance_after, created_by)
  values (p_request, p_staff, p_amount, p_method, nullif(btrim(p_txn), ''), nullif(btrim(p_notes), ''), p_paid_on, owed - p_amount, auth.uid()) returning * into p;
  perform pay_allocate(p_staff, p_amount, p.id, null);
  perform pay_log(p_staff, null, p.id, 'payment', p.ref || ': ' || pay_money(p_amount) || ', balance ' || pay_money(owed - p_amount));
  perform pay_notify(p_staff, case when owed - p_amount > 0 then 'Part payment recorded' else 'Payment Successful!' end,
    'Your payment of ' || pay_money(p_amount) || ' has been recorded by NO JAMUS COLLECTION.' || case when owed - p_amount > 0 then ' Balance: ' || pay_money(owed - p_amount) || '.' else '' end,
    '#/mypay/receipt/' || p.id);
  return p.id;
end $$;

-- For a payment entered by mistake. The record stays; the money returns to outstanding.
create function public.pay_reverse_payment(p_payment uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare p pay_payments; why text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform pay_need_owner();
  select * into p from pay_payments where id = p_payment for update;
  if p.id is null or p.status <> 'paid' then raise exception 'That payment cannot be reversed'; end if;
  if why is null then raise exception 'Write the reason'; end if;
  perform pg_advisory_xact_lock(hashtext(p.staff_id::text));
  delete from pay_allocations where payment_id = p.id;
  update pay_payments set status = 'reversed', reversed_reason = why, reversed_at = now() where id = p.id;
  perform pay_log(p.staff_id, null, p.id, 'payment reversed', p.ref || ': ' || why);
  perform pay_notify(p.staff_id, 'Payment record reversed', p.ref || ' (' || pay_money(p.amount) || ') was reversed: ' || why, '#/mypay/receipt/' || p.id);
end $$;

create function public.pay_set_profile(p_staff uuid, p_role_title text, p_frequency text) returns void language plpgsql security definer set search_path = public as $$
declare old text;
begin
  perform pay_need_owner();
  if p_frequency not in ('daily','weekly','monthly') then raise exception 'Choose daily, weekly or monthly'; end if;
  select frequency into old from pay_profiles where staff_id = p_staff for update;
  if old is null then raise exception 'Staff member not found'; end if;
  update pay_profiles set role_title = nullif(btrim(p_role_title), ''), frequency = p_frequency, requested_frequency = null, updated_at = now() where staff_id = p_staff;
  perform pay_redate(p_staff);
  perform pay_log(p_staff, null, null, 'payroll settings', 'Paid ' || p_frequency);
  if old <> p_frequency then perform pay_notify(p_staff, 'Payment arrangement updated', 'You are now paid ' || p_frequency || '.', '#/mypay'); end if;
end $$;

create function public.pay_request_frequency(p_frequency text) returns void language plpgsql security definer set search_path = public as $$
declare me profiles;
begin
  select * into me from profiles where id = auth.uid() and is_active and role = 'staff';
  if me.id is null then raise exception 'Only an active staff account can do this'; end if;
  if p_frequency not in ('daily','weekly','monthly') then raise exception 'Choose daily, weekly or monthly'; end if;
  update pay_profiles set requested_frequency = nullif(p_frequency, frequency), updated_at = now() where staff_id = me.id;
  perform pay_log(me.id, null, null, 'frequency request', p_frequency);
  if exists (select 1 from pay_profiles where staff_id = me.id and requested_frequency is not null) then
    perform pay_notify(null, 'Payment frequency request', me.full_name || ' asks to be paid ' || p_frequency, '#/payroll/staff/' || me.id); end if;
end $$;

create function public.pay_set_config(p_weekly int, p_monthly int, p_offset int) returns void language plpgsql security definer set search_path = public as $$
begin
  perform pay_need_owner();
  update pay_config set weekly_day = p_weekly, monthly_day = p_monthly, daily_offset = p_offset where id = 1;
  perform pay_redate(null);
  perform pay_log(null, null, null, 'paydays changed', 'Weekly day ' || p_weekly || ', monthly date ' || p_monthly);
end $$;

create function public.pay_delete_category(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform pay_need_owner();
  if exists (select 1 from pay_submissions where category_id = p_id) then
    update pay_categories set active = false where id = p_id;      -- keep it for past records
    delete from pay_rates where category_id = p_id;
  else delete from pay_categories where id = p_id; end if;
end $$;

create function public.pay_rate_log() returns trigger language plpgsql security definer set search_path = public as $$
declare r pay_rates; cat text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select name into cat from pay_categories where id = r.category_id;
  if exists (select 1 from profiles where id = r.staff_id) then
    perform pay_log(r.staff_id, null, null, 'rate', coalesce(cat, 'Work') || case when tg_op = 'DELETE' then ' rate removed' else ': ' || pay_money(r.rate) end);
  end if;
  return null;
end $$;
create trigger trg_pay_rates_log after insert or update or delete on public.pay_rates for each row execute function public.pay_rate_log();

-- every staff account gets a payroll profile
create function public.pay_make_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'staff' then insert into pay_profiles (staff_id) values (new.id) on conflict do nothing; end if;
  return new;
end $$;
create trigger trg_profiles_payroll after insert on public.profiles for each row execute function public.pay_make_profile();
insert into public.pay_profiles (staff_id) select id from public.profiles where role = 'staff' order by created_at;

-- ---------- access ----------
alter table public.pay_config enable row level security;
alter table public.pay_profiles enable row level security;
alter table public.pay_categories enable row level security;
alter table public.pay_rates enable row level security;
alter table public.pay_submissions enable row level security;
alter table public.pay_earnings enable row level security;
alter table public.pay_payments enable row level security;
alter table public.pay_allocations enable row level security;
alter table public.pay_history enable row level security;

create policy pay_config_read on public.pay_config for select to authenticated using (public.is_active_user());
create policy pay_cat_read on public.pay_categories for select to authenticated using (public.is_active_user());
create policy pay_cat_add on public.pay_categories for insert to authenticated with check (public.is_owner());
create policy pay_cat_edit on public.pay_categories for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy pay_rates_read on public.pay_rates for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));
create policy pay_rates_owner on public.pay_rates for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy pay_profiles_read on public.pay_profiles for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));
create policy pay_sub_read on public.pay_submissions for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));
create policy pay_earn_read on public.pay_earnings for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));
create policy pay_paid_read on public.pay_payments for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));
create policy pay_alloc_read on public.pay_allocations for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));
create policy pay_hist_read on public.pay_history for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'pay\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('pay_submit','pay_review','pay_adjust','pay_record_payment','pay_reverse_payment','pay_set_profile','pay_request_frequency','pay_set_config','pay_delete_category') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
revoke all on sequence public.pay_staff_seq, public.pay_work_seq, public.pay_payment_seq from anon;

-- photos of completed work (private)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nojamus-work', 'nojamus-work', false, 5242880, array['image/jpeg','image/png','image/webp']);
create policy nj_work_insert on storage.objects for insert to authenticated with check (bucket_id = 'nojamus-work' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active_user());
create policy nj_work_select on storage.objects for select to authenticated using (bucket_id = 'nojamus-work' and (public.is_owner() or ((storage.foldername(name))[1] = auth.uid()::text and public.is_active_user())));

-- starting work categories (edit or delete them in the app)
insert into public.pay_categories (grp, name) values
 ('Tailoring','Skirt and blouse'),('Tailoring','Gown'),('Tailoring','Bubu'),('Tailoring','Kaftan'),('Tailoring','Two-piece outfit'),('Tailoring','Children''s clothes'),('Tailoring','Other custom sewing'),
 ('Specialised work','Stone attachment'),('Specialised work','Beadwork'),('Specialised work','Embroidery'),('Specialised work','Lace application'),('Specialised work','Finishing and detailing'),
 ('Support work','Helping with sewing'),('Support work','Fabric preparation'),('Support work','Cutting assistance'),('Support work','Other assigned task');
