-- Apply after seller-session-lock and beat-uploads. Never revive previously idle sessions.
alter table jt_private.seller_sessions
  add column idle_timeout interval not null default interval '30 minutes';

create or replace function public.jt_create_seller_session(p_user_id uuid,p_auth_session_id uuid,p_hash text,p_payload text,p_mfa boolean,p_previous text default null)
returns boolean language plpgsql security invoker set search_path='' as $$
declare owner jt_private.seller_identity;
begin
  select * into owner from jt_private.seller_identity where singleton for update;
  if not owner.enabled or not exists(select 1 from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=p_user_id and lower(u.email)=owner.email and u.email_confirmed_at is not null and s.id=p_auth_session_id)
    or (owner.user_id is not null and owner.user_id<>p_user_id) then return false; end if;
  -- Pin the manually provisioned, confirmed owner on their first verified login.
  update jt_private.seller_identity set user_id=p_user_id where singleton and user_id is null;
  delete from jt_private.seller_sessions where expires_at<now() or last_seen_at<now()-idle_timeout;
  insert into jt_private.seller_sessions(token_hash,user_id,auth_session_id,payload,mfa,expires_at,idle_timeout)
    values(p_hash,p_user_id,p_auth_session_id,p_payload,p_mfa,now()+case when p_mfa then interval '24 hours' else interval '10 minutes' end,
      case when p_mfa then interval '2 hours' else interval '10 minutes' end);
  if p_previous is not null then delete from jt_private.seller_sessions where token_hash=p_previous and user_id=p_user_id; end if;
  return true;
end $$;

create or replace function public.jt_acquire_seller_session(p_hash text,p_lease text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s jt_private.seller_sessions;
begin
  update jt_private.seller_sessions ss set lease_id=p_lease,lease_until=now()+interval '30 seconds'
  where ss.token_hash=p_hash and ss.expires_at>now() and ss.last_seen_at>now()-ss.idle_timeout
    and (ss.lease_until is null or ss.lease_until<now())
    and exists(select 1 from jt_private.seller_identity i join auth.users u on u.id=i.user_id
      join auth.sessions a on a.user_id=u.id
      where i.enabled and i.user_id=ss.user_id and lower(u.email)=i.email and u.email_confirmed_at is not null and a.id=ss.auth_session_id)
  returning ss.* into s;
  if not found then
    if exists(select 1 from jt_private.seller_sessions ss where ss.token_hash=p_hash and ss.expires_at>now() and ss.last_seen_at>now()-ss.idle_timeout and ss.lease_until>now()) then return jsonb_build_object('busy',true); end if;
    return null;
  end if;
  return jsonb_build_object('payload',s.payload,'userId',s.user_id,'authSessionId',s.auth_session_id,'mfa',s.mfa);
end $$;

create or replace function jt_private.require_seller(p_hash text)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from jt_private.seller_sessions s join jt_private.seller_identity i on i.user_id=s.user_id
    join auth.sessions a on a.user_id=s.user_id and a.id=s.auth_session_id
    join auth.users u on u.id=i.user_id
    where s.token_hash=p_hash and s.mfa and s.expires_at>now() and s.last_seen_at>now()-s.idle_timeout
      and i.enabled and lower(u.email)=i.email and u.email_confirmed_at is not null) then
    raise exception 'SELLER_SESSION_REQUIRED' using errcode='42501';
  end if;
end $$;
