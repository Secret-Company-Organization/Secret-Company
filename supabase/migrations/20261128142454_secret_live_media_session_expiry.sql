alter table public.sc_live_rooms add column media_expires_at timestamptz;
create index sc_live_media_expiration_idx on public.sc_live_rooms (media_expires_at)
 where provider_room_name is not null and media_expires_at is not null;
