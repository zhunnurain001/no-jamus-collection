-- Lets the owner cancel finished work, a bonus or a deduction. Run once, after tasks.sql.
create function public.pay_cancel_earning(p_earning uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare e pay_earnings; why text := nullif(btrim(coalesce(p_reason, '')), ''); refs text;
begin
  perform pay_need_owner();
  select * into e from pay_earnings where id = p_earning;
  if e.id is null then raise exception 'Already cancelled, or not found'; end if;
  perform pg_advisory_xact_lock(hashtext(e.staff_id::text));     -- same lock as payments
  select * into e from pay_earnings where id = p_earning for update;
  if e.id is null then raise exception 'Already cancelled, or not found'; end if;
  if why is null then raise exception 'Write the reason'; end if;
  if e.kind = 'deduction' then
    delete from pay_allocations where deduction_id = e.id;
  else
    select string_agg(distinct p.ref, ', ') into refs from pay_allocations a join pay_payments p on p.id = a.payment_id where a.earning_id = e.id;
    if refs is not null then raise exception 'This money is already in payment %. Cancel that payment first, then cancel this.', refs; end if;
    if exists (select 1 from pay_allocations where earning_id = e.id) then raise exception 'A deduction was taken from this. Cancel the deduction first, then cancel this.'; end if;
  end if;
  delete from pay_earnings where id = e.id;
  if e.submission_id is not null then
    update pay_submissions set status = 'rejected', approved_amount = null, feedback = why, reviewed_by = auth.uid(), reviewed_at = now() where id = e.submission_id;
  end if;
  update pay_tasks set status = 'cancelled' where id = e.request_id;
  perform pay_log(e.staff_id, e.submission_id, null, e.kind || ' cancelled', e.description || ', ' || pay_money(abs(e.amount)) || ': ' || why);
  perform pay_notify(e.staff_id, case e.kind when 'work' then 'Work cancelled' when 'bonus' then 'Bonus cancelled' else 'Deduction cancelled' end,
    e.description || ' (' || pay_money(abs(e.amount)) || '): ' || why, '#/mypay');
end $$;
revoke all on function public.pay_cancel_earning(uuid, text) from public, anon;
grant execute on function public.pay_cancel_earning(uuid, text) to authenticated;
