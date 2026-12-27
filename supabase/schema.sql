-- Misiones Secretas — Fase 2 (y base segura para las fases siguientes)
-- Ejecutar completo desde Supabase > SQL Editor > New query.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  occasion text not null check (occasion in ('cena','cumpleanos')),
  status text not null default 'waiting' check (status in ('waiting','active','finished')),
  host_user_id uuid not null,
  mission_count integer not null default 3 check (mission_count between 1 and 10),
  created_at timestamptz not null default now()
);

create table if not exists public.players (
  user_id uuid primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  nickname text not null check (char_length(trim(nickname)) between 1 and 24),
  points integer not null default 0,
  joined_at timestamptz not null default now()
);
create unique index if not exists players_unique_nickname_per_game on public.players(game_id, lower(nickname));
create index if not exists players_game_idx on public.players(game_id);

alter table public.games enable row level security;
alter table public.players enable row level security;
create or replace function public.is_game_member(p_game_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.players p where p.game_id=p_game_id and p.user_id=(select auth.uid()))
$$;
revoke all on function public.is_game_member(uuid) from public;
grant execute on function public.is_game_member(uuid) to authenticated;
drop policy if exists "game members can read game" on public.games;
create policy "game members can read game" on public.games for select to authenticated
  using (public.is_game_member(games.id));
drop policy if exists "members can see room roster" on public.players;
create policy "members can see room roster" on public.players for select to authenticated
  using (public.is_game_member(players.game_id));
-- No direct client writes. All mutations go through the checked RPC functions below.

create or replace function public.create_game(p_nickname text, p_occasion text, p_mission_count integer default 3)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_game public.games; v_code text; v_nick text := trim(p_nickname);
begin
  if v_uid is null then raise exception 'Inicia sesión anónima para crear la partida.'; end if;
  if char_length(v_nick) not between 1 and 24 then raise exception 'El apodo debe tener entre 1 y 24 caracteres.'; end if;
  if p_occasion not in ('cena','cumpleanos') then raise exception 'Elige cena o cumpleaños.'; end if;
  if p_mission_count not between 1 and 10 then raise exception 'Elige entre 1 y 10 misiones.'; end if;
  if exists (select 1 from public.players where user_id = v_uid) then raise exception 'Ya tienes un sitio en una partida. Vuelve a ella desde el enlace.'; end if;
  loop
    v_code := upper(substr(encode(extensions.gen_random_bytes(5),'hex'),1,6));
    exit when not exists (select 1 from public.games where code = v_code);
  end loop;
  insert into public.games(code,occasion,host_user_id,mission_count) values(v_code,p_occasion,v_uid,p_mission_count) returning * into v_game;
  insert into public.players(user_id,game_id,nickname) values(v_uid,v_game.id,v_nick);
  return jsonb_build_object('game_id',v_game.id,'code',v_game.code,'user_id',v_uid);
end $$;

create or replace function public.join_game(p_code text, p_nickname text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_game public.games; v_nick text := trim(p_nickname); v_count integer;
begin
  if v_uid is null then raise exception 'Inicia sesión anónima para unirte.'; end if;
  if char_length(v_nick) not between 1 and 24 then raise exception 'El apodo debe tener entre 1 y 24 caracteres.'; end if;
  if exists (select 1 from public.players where user_id = v_uid) then raise exception 'Este navegador ya tiene un sitio en una partida.'; end if;
  select * into v_game from public.games where code = upper(trim(p_code)) and status = 'waiting' for update;
  if not found then raise exception 'No encuentro una sala abierta con ese código.'; end if;
  select count(*) into v_count from public.players where game_id = v_game.id;
  if v_count >= 15 then raise exception 'La sala está completa (máximo 15 agentes).'; end if;
  if exists(select 1 from public.players where game_id = v_game.id and lower(nickname)=lower(v_nick)) then raise exception 'Ese apodo ya está en la sala. Prueba otro.'; end if;
  insert into public.players(user_id,game_id,nickname) values(v_uid,v_game.id,v_nick);
  return jsonb_build_object('game_id',v_game.id,'code',v_game.code,'user_id',v_uid);
end $$;

create or replace function public.kick_player(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_game_id uuid;
begin
  select id into v_game_id from public.games where host_user_id=v_uid and status='waiting';
  if v_game_id is null then raise exception 'Solo el anfitrión puede expulsar en la sala de espera.'; end if;
  if p_user_id=v_uid then raise exception 'No puedes expulsarte a ti mismo.'; end if;
  delete from public.players where user_id=p_user_id and game_id=v_game_id;
  if not found then raise exception 'Ese agente ya no está en la sala.'; end if;
end $$;

create or replace function public.start_game()
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_game_id uuid; v_count integer;
begin
  select id into v_game_id from public.games where host_user_id=v_uid and status='waiting' for update;
  if v_game_id is null then raise exception 'Solo el anfitrión puede empezar esta sala.'; end if;
  select count(*) into v_count from public.players where game_id=v_game_id;
  if v_count < 3 or v_count > 15 then raise exception 'Para empezar hacen falta entre 3 y 15 agentes.'; end if;
  update public.games set status='active' where id=v_game_id;
end $$;

revoke all on function public.create_game(text,text,integer) from public;
revoke all on function public.join_game(text,text) from public;
revoke all on function public.kick_player(uuid) from public;
revoke all on function public.start_game() from public;
grant execute on function public.create_game(text,text,integer) to authenticated;
grant execute on function public.join_game(text,text) to authenticated;
grant execute on function public.kick_player(uuid) to authenticated;
grant execute on function public.start_game() to authenticated;
grant select on public.games, public.players to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='games') then
    alter publication supabase_realtime add table public.games;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='players') then
    alter publication supabase_realtime add table public.players;
  end if;
end $$;
