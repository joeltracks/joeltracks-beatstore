-- The public count is separate from consented favorite-save analytics.
create table jt_private.beat_favorites (
  beat_id uuid not null references jt_private.beats(id) on delete cascade,
  browser_hash text not null check (browser_hash ~ '^[a-f0-9]{64}$'),
  primary key (beat_id, browser_hash)
);

alter table jt_private.beat_favorites enable row level security;
create policy deny_direct_clients on jt_private.beat_favorites
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on jt_private.beat_favorites from public, anon, authenticated;
grant select, insert, delete on jt_private.beat_favorites to service_role;

create function public.jt_beat_favorite_count(p_beat uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select (select count(*) from jt_private.beat_favorites f where f.beat_id = p_beat)
  from jt_private.beat_publications p where p.beat_id = p_beat and p.is_published;
$$;

create function public.jt_set_beat_favorite(p_beat uuid, p_browser_hash text, p_liked boolean)
returns bigint language plpgsql security invoker set search_path = '' as $$
begin
  if p_browser_hash is null or p_browser_hash !~ '^[a-f0-9]{64}$' or p_liked is null then
    raise exception 'INVALID_FAVORITE';
  end if;

  perform 1 from jt_private.beat_publications p where p.beat_id = p_beat and p.is_published for share;
  if not found then return null; end if;
  if not jt_private.allow_access_request('beat-favorites:' || p_beat::text, 300) then
    raise exception 'FAVORITE_RATE_LIMIT';
  end if;

  if p_liked then
    insert into jt_private.beat_favorites(beat_id, browser_hash) values (p_beat, p_browser_hash)
      on conflict (beat_id, browser_hash) do nothing;
  else
    delete from jt_private.beat_favorites f where f.beat_id = p_beat and f.browser_hash = p_browser_hash;
  end if;

  return public.jt_beat_favorite_count(p_beat);
end;
$$;

revoke all on function public.jt_beat_favorite_count(uuid), public.jt_set_beat_favorite(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.jt_beat_favorite_count(uuid), public.jt_set_beat_favorite(uuid, text, boolean)
  to service_role;
