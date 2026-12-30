-- Pictures on website bookings (run after the website tables and customer-portal.sql)
alter table public.booking_requests add column if not exists images text[] not null default '{}';
alter table public.booking_requests drop constraint if exists booking_images_max;
alter table public.booking_requests add constraint booking_images_max check (cardinality(images) <= 3);
drop policy if exists booking_public_insert on public.booking_requests;
create policy booking_public_insert on public.booking_requests for insert to anon, authenticated with check (
  status = 'new' and not exists (select 1 from unnest(images) i
    where i is null or i not like 'booking/' || coalesce(auth.uid()::text, '-') || '/%'));
create or replace function public.booking_upload_room() returns boolean
language sql stable security definer set search_path to 'public' as $f$
  select count(*) < 15 from storage.objects
  where bucket_id = 'nojamus-requests' and name like 'booking/' || auth.uid()::text || '/%'
    and created_at > now() - interval '24 hours';
$f$;
revoke execute on function public.booking_upload_room() from public, anon;
grant execute on function public.booking_upload_room() to authenticated;
drop policy if exists nj_booking_insert on storage.objects;
create policy nj_booking_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'nojamus-requests' and (storage.foldername(name))[1] = 'booking'
  and (storage.foldername(name))[2] = auth.uid()::text and public.booking_upload_room());
drop policy if exists nj_booking_staff_read on storage.objects;
create policy nj_booking_staff_read on storage.objects for select to authenticated using (
  bucket_id = 'nojamus-requests' and (storage.foldername(name))[1] = 'booking'
  and ((storage.foldername(name))[2] = auth.uid()::text or public.has_perm('manage_appointments')));
