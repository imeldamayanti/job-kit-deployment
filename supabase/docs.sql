-- job-kit user documents (web app). Run once in the Supabase SQL editor, after sync.sql (delete_account() lives
-- there and removes these rows through on delete cascade). Safe to run again.
-- One row per data kind, JSON, with a version for conflict checks. Clients may only READ and DELETE their own
-- rows; every write goes through put_user_doc(), which checks the version the caller last saw.

create table if not exists public.user_docs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('profile', 'applications', 'tailoredCvs', 'coverLetters', 'feed', 'feedSettings')),
  data jsonb not null,
  version integer not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind)
);

alter table public.user_docs enable row level security;

drop policy if exists "own rows: select" on public.user_docs;
drop policy if exists "own rows: delete" on public.user_docs;

create policy "own rows: select" on public.user_docs for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows: delete" on public.user_docs for delete to authenticated using ((select auth.uid()) = user_id);

-- No insert or update for clients: those only happen inside put_user_doc().
revoke all on public.user_docs from public, anon, authenticated;
grant select, delete on public.user_docs to authenticated;

-- Writes one document with an optimistic version check.
--   p_expected = 0   the row must not exist yet
--   p_expected = n   the row must still be at version n
-- Returns {"ok": true, "version": n} on success, {"ok": false, "reason": "conflict", "version": v, "data": <server data>}
-- when the row moved on (v = 0 and data = null when there is no row), or {"ok": false, "reason": "too-large"}.
-- A kind outside the allowed list fails the table's check constraint when the row is created.
create or replace function public.put_user_doc(p_kind text, p_data jsonb, p_expected integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_version integer;
  v_data jsonb;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  if octet_length(p_data::text) > 4000000 then
    return jsonb_build_object('ok', false, 'reason', 'too-large');
  end if;

  if p_expected = 0 then
    insert into public.user_docs (user_id, kind, data, version)
    values (v_user, p_kind, p_data, 1)
    on conflict (user_id, kind) do nothing
    returning version into v_version;
  else
    -- The row lock taken here makes two racing writers with the same expected version resolve to one winner.
    update public.user_docs
       set data = p_data, version = version + 1, updated_at = now()
     where user_id = v_user and kind = p_kind and version = p_expected
    returning version into v_version;
  end if;

  if v_version is not null then
    return jsonb_build_object('ok', true, 'version', v_version);
  end if;

  select version, data into v_version, v_data
    from public.user_docs where user_id = v_user and kind = p_kind;
  return jsonb_build_object('ok', false, 'reason', 'conflict', 'version', coalesce(v_version, 0), 'data', v_data);
end;
$$;

revoke all on function public.put_user_doc(text, jsonb, integer) from public, anon;
grant execute on function public.put_user_doc(text, jsonb, integer) to authenticated;
