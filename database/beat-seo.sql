create table jt_private.beat_seo (
  beat_id uuid primary key references jt_private.beats(id) on delete cascade,
  title text not null check (length(title)<=100),
  description text not null check (length(description)<=320),
  slug text not null check (slug='' or (length(slug)<=68 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')),
  version integer not null default 1
);
alter table jt_private.beat_seo enable row level security;
revoke all on jt_private.beat_seo from public,anon,authenticated;

-- Always use the publication filter and order from the original catalog.
create function public.jt_search_catalog() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(item || jsonb_build_object('searchOverrides',to_jsonb(s)-'beat_id') order by ord),'[]'::jsonb)
  from jsonb_array_elements(public.jt_public_catalog()) with ordinality as t(item,ord)
  left join jt_private.beat_seo s on s.beat_id=(item->>'id')::uuid
$$;

create function public.jt_save_beat_seo(p_hash text,p_id uuid,p_title text,p_description text,p_slug text,p_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v integer;
begin
  perform jt_private.require_seller(p_hash);
  perform 1 from jt_private.beat_publications where beat_id=p_id and is_published for update;
  if not found then raise exception 'VERSION_CHANGED'; end if;
  if p_version=0 then
    insert into jt_private.beat_seo(beat_id,title,description,slug)
    values(p_id,p_title,p_description,p_slug) on conflict do nothing returning version into v;
  else
    update jt_private.beat_seo set title=p_title,description=p_description,slug=p_slug,version=version+1
    where beat_id=p_id and version=p_version returning version into v;
  end if;
  if v is null then raise exception 'VERSION_CHANGED'; end if;
  return jsonb_build_object('version',v);
end $$;
revoke all on function public.jt_search_catalog(),public.jt_save_beat_seo(text,uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.jt_search_catalog(),public.jt_save_beat_seo(text,uuid,text,text,text,integer) to service_role;
