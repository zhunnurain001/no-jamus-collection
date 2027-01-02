-- Assigned work. Run once in Supabase -> SQL Editor, after staff-payroll.sql. Safe to run: adds new things only.
-- Marking a task done adds its pay to the staff member's earnings, with no approval step.
begin;

create sequence public.pay_task_seq;

create table public.pay_tasks (
  id uuid primary key,
  ref text not null unique default 'TK-' || lpad(nextval('public.pay_task_seq')::text, 5, '0'),
  staff_id uuid not null references public.profiles(id),
  title text not null check (char_length(title) between 2 and 120),
  details text check (char_length(details) <= 1500),
  order_ref text check (char_length(order_ref) <= 120),
  amount numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  due_date date,
  media jsonb not null default '[]',
  status text not null default 'assigned' check (status in ('assigned','seen','done','cancelled')),
  seen_at timestamptz,
  done_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index pay_tasks_staff on public.pay_tasks (staff_id, created_at desc);

alter table public.pay_tasks enable row level security;
create policy pay_tasks_read on public.pay_tasks for select to authenticated using (public.is_owner() or (staff_id = auth.uid() and public.is_active_user()));

create function public.task_assign(p_id uuid, p_staff uuid, p_title text, p_details text, p_order_ref text, p_amount numeric, p_due date, p_media jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare t pay_tasks;
begin
  perform pay_need_owner();
  if exists (select 1 from pay_tasks where id = p_id) then return p_id; end if;   -- same form sent twice
  if not exists (select 1 from profiles where id = p_staff and role = 'staff' and is_active) then raise exception 'Choose an active staff member'; end if;
  if char_length(btrim(coalesce(p_title, ''))) < 2 then raise exception 'Write what the task is'; end if;
  p_amount := round(p_amount, 2);
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 then raise exception 'Enter what you will pay'; end if;
  insert into pay_tasks (id, staff_id, title, details, order_ref, amount, due_date, media, created_by)
  values (p_id, p_staff, btrim(p_title), nullif(btrim(p_details), ''), nullif(btrim(p_order_ref), ''), p_amount, p_due, coalesce(p_media, '[]'), auth.uid())
  returning * into t;
  perform pay_log(p_staff, null, null, 'task assigned', t.ref || ': ' || t.title || ', ' || pay_money(t.amount));
  perform pay_notify(p_staff, 'New task for you', t.title || ' (' || pay_money(t.amount) || ')', '#/tasks/' || t.id);
  return t.id;
end $$;

create function public.task_seen(p_id uuid) returns void language sql security definer set search_path = public as $$
  update pay_tasks set status = 'seen', seen_at = now() where id = p_id and staff_id = auth.uid() and status = 'assigned' and is_active_user() $$;

create function public.task_done(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare t pay_tasks; freq text;
begin
  select * into t from pay_tasks where id = p_id and staff_id = auth.uid() and is_active_user() for update;
  if t.id is null then raise exception 'Task not found'; end if;
  if t.status = 'done' then return; end if;   -- pressed twice: pay once
  if t.status = 'cancelled' then raise exception 'This task was cancelled'; end if;
  select coalesce((select frequency from pay_profiles where staff_id = t.staff_id), 'weekly') into freq;
  update pay_tasks set status = 'done', done_at = now(), seen_at = coalesce(seen_at, now()) where id = t.id;
  insert into pay_earnings (staff_id, request_id, kind, category_name, description, amount, earned_on, due_on, created_by)
  values (t.staff_id, t.id, 'work', 'Assigned task', t.ref || ': ' || t.title, t.amount, pay_today(), pay_due(freq, pay_today()), t.created_by);
  perform pay_log(t.staff_id, null, null, 'task done', t.ref || ': ' || pay_money(t.amount));
  perform pay_notify(null, 'Task finished', (select full_name from profiles where id = t.staff_id) || ' finished ' || t.title || ' (' || pay_money(t.amount) || ' added)', '#/tasks/' || t.id);
end $$;

create function public.task_cancel(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare t pay_tasks;
begin
  perform pay_need_owner();
  update pay_tasks set status = 'cancelled' where id = p_id and status in ('assigned','seen') returning * into t;
  if t.id is null then raise exception 'A finished task cannot be cancelled'; end if;
  perform pay_log(t.staff_id, null, null, 'task cancelled', t.ref || ': ' || t.title);
  perform pay_notify(t.staff_id, 'Task cancelled', t.title, '#/tasks/' || t.id);
end $$;

revoke all on function public.task_assign(uuid, uuid, text, text, text, numeric, date, jsonb), public.task_seen(uuid), public.task_done(uuid), public.task_cancel(uuid) from public, anon;
grant execute on function public.task_assign(uuid, uuid, text, text, text, numeric, date, jsonb), public.task_seen(uuid), public.task_done(uuid), public.task_cancel(uuid) to authenticated;
revoke all on sequence public.pay_task_seq from anon;

-- task photos, voice notes and videos (private)
insert into storage.buckets (id, name, public, file_size_limit) values ('nojamus-tasks', 'nojamus-tasks', false, 52428800);
create policy nj_task_insert on storage.objects for insert to authenticated with check (bucket_id = 'nojamus-tasks' and public.is_owner());
create policy nj_task_select on storage.objects for select to authenticated using (bucket_id = 'nojamus-tasks' and (public.is_owner() or ((storage.foldername(name))[1] = auth.uid()::text and public.is_active_user())));

commit;
