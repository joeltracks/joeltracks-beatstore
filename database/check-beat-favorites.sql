-- Test fixture only. All simulated beats and favorites are rolled back.
begin;
set local role service_role;

do $$
declare
  first_beat uuid := gen_random_uuid();
  second_beat uuid := gen_random_uuid();
  first_browser text := repeat('a', 64);
  second_browser text := repeat('b', 64);
begin
  insert into jt_private.beats(id, title, genre, bpm) values
    (first_beat, 'First favorite fixture', 'R&B Beats', 90),
    (second_beat, 'Second favorite fixture', 'R&B Beats', 92);
  insert into jt_private.beat_publications(beat_id, version, snapshot, duration) values
    (first_beat, gen_random_uuid(), '{}', 100),
    (second_beat, gen_random_uuid(), '{}', 100);

  assert public.jt_beat_favorite_count(first_beat) = 0;
  assert public.jt_set_beat_favorite(first_beat, first_browser, true) = 1;
  assert public.jt_set_beat_favorite(first_beat, first_browser, true) = 1;
  assert public.jt_set_beat_favorite(first_beat, second_browser, true) = 2;
  assert public.jt_set_beat_favorite(second_beat, first_browser, true) = 1;
  assert public.jt_set_beat_favorite(first_beat, first_browser, false) = 1;
  assert public.jt_set_beat_favorite(first_beat, first_browser, false) = 1;
  assert public.jt_set_beat_favorite(first_beat, second_browser, false) = 0;
  assert public.jt_beat_favorite_count(second_beat) = 1;

  update jt_private.beat_publications set is_published = false where beat_id = second_beat;
  assert public.jt_beat_favorite_count(second_beat) is null;
  assert public.jt_set_beat_favorite(second_beat, second_browser, true) is null;
  update jt_private.beat_publications set is_published = true where beat_id = second_beat;
  assert public.jt_beat_favorite_count(second_beat) = 1;
  assert public.jt_beat_favorite_count(gen_random_uuid()) is null;

  begin
    perform public.jt_set_beat_favorite(first_beat, 'invalid', true);
    raise exception 'TEST_EXPECTED_INVALID_FAVORITE';
  exception when raise_exception then
    if sqlerrm <> 'INVALID_FAVORITE' then raise; end if;
  end;

  update jt_private.access_rate_limits set requests = 300 where bucket = 'beat-favorites:' || first_beat::text;
  begin
    perform public.jt_set_beat_favorite(first_beat, first_browser, true);
    raise exception 'TEST_EXPECTED_RATE_LIMIT';
  exception when raise_exception then
    if sqlerrm <> 'FAVORITE_RATE_LIMIT' then raise; end if;
  end;
  assert public.jt_beat_favorite_count(first_beat) = 0;

  assert not has_table_privilege('anon', 'jt_private.beat_favorites', 'select');
  assert not has_table_privilege('authenticated', 'jt_private.beat_favorites', 'insert');
  assert not has_function_privilege('anon', 'public.jt_beat_favorite_count(uuid)', 'execute');
  assert not has_function_privilege('authenticated', 'public.jt_set_beat_favorite(uuid,text,boolean)', 'execute');
end;
$$;

rollback;
