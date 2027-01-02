-- Profile photos (already applied). A small square photo is kept on the account itself.
-- Existing rules decide who can change it: each person their own, the owner anyone's.
alter table public.profiles add column if not exists avatar text;
alter table public.profiles drop constraint if exists profiles_avatar_chk;
alter table public.profiles add constraint profiles_avatar_chk check (avatar is null or (length(avatar) <= 80000 and avatar ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'));
