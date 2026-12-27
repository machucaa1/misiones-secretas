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
alter table public.players add column if not exists change_used boolean not null default false;
alter table public.players add column if not exists last_seen_at timestamptz not null default now();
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
  delete from public.games where created_at < now() - interval '30 days';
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

create table if not exists public.mission_catalog (
  id integer generated by default as identity primary key,
  text_template text not null,
  enabled boolean not null default true
);
insert into public.mission_catalog (id,text_template) values
 (1,'Consigue que {o} diga «croqueta».'),(2,'Haz que {o} te cuente un viaje.'),(3,'Consigue que {o} choque los cinco contigo.'),
 (4,'Haz que {o} brinde contigo.'),(5,'Consigue que {o} te pase una servilleta.'),(6,'Haz que {o} imite a un animal.'),
 (7,'Consigue que {o} cante un trocito de canción.'),(8,'Haz que {o} te enseñe una foto que quiera compartir.'),(9,'Consigue que {o} diga un refrán.'),
 (10,'Haz que {o} te recomiende una serie.'),(11,'Consigue que {o} pregunte «¿en serio?».'),(12,'Haz que {o} repita una palabra que tú hayas inventado.'),
 (13,'Consigue que {o} te dé las gracias dos veces.'),(14,'Haz que {o} adivine un número.'),(15,'Consigue que {o} haga un gesto de pulgar arriba.'),
 (16,'Haz que {o} hable de su comida favorita.'),(17,'Consigue que {o} mire al techo.'),(18,'Haz que {o} cuente un chiste.'),
 (19,'Consigue que {o} te sirva agua.'),(20,'Haz que {o} diga el nombre de un país.'),
 (21,'Consigue que {o} pose para una foto contigo.'),(22,'Haz que {o} hable de su primer trabajo o asignatura favorita.'),
 (23,'Consigue que {o} diga «qué fuerte».'),(24,'Haz que {o} aplauda.'),(25,'Consigue que {o} te explique cómo se hace una receta.'),
 (26,'Haz que {o} diga un trabalenguas.'),(27,'Consigue que {o} te dé la razón.'),(28,'Haz que {o} nombre tres frutas.'),
 (29,'Consigue que {o} pruebe a guiñar un ojo.'),(30,'Haz que {o} hable con acento inventado.'),
 (31,'Consigue que {o} te preste un boli u objeto pequeño.'),(32,'Haz que {o} cuente una anécdota de la infancia.'),
 (33,'Consigue que {o} diga «detective».'),(34,'Haz que {o} te haga un cumplido.'),(35,'Consigue que {o} tararee contigo.'),
 (36,'Haz que {o} dibuje algo.'),(37,'Consigue que {o} diga qué superpoder querría.'),(38,'Haz que {o} se ría con una mueca.'),
 (39,'Consigue que {o} te enseñe un paso de baile.'),(40,'Haz que {o} diga «hasta luego» sin que nadie se vaya.')
on conflict (id) do update set text_template=excluded.text_template;
select setval(pg_get_serial_sequence('public.mission_catalog','id'), greatest((select max(id) from public.mission_catalog),1));

create table if not exists public.game_missions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  owner_id uuid not null references public.players(user_id) on delete cascade,
  target_id uuid not null references public.players(user_id) on delete cascade,
  catalog_id integer not null references public.mission_catalog(id),
  title text not null,
  status text not null default 'active' check(status in ('active','completed','cancelled')),
  created_at timestamptz not null default now()
);
create index if not exists game_missions_owner_idx on public.game_missions(game_id,owner_id);
create table if not exists public.mission_requests (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  mission_id uuid not null references public.game_missions(id) on delete cascade,
  kind text not null check(kind in ('fulfilled','accusation')),
  requester_id uuid not null references public.players(user_id) on delete cascade,
  responder_id uuid not null references public.players(user_id) on delete cascade,
  description text,
  status text not null default 'pending' check(status in ('pending','accepted','rejected')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
create index if not exists mission_requests_game_idx on public.mission_requests(game_id,created_at desc);
alter table public.mission_catalog enable row level security;
alter table public.game_missions enable row level security;
alter table public.mission_requests enable row level security;
drop policy if exists "mission catalog is readable" on public.mission_catalog;
create policy "mission catalog is readable" on public.mission_catalog for select to authenticated using (enabled);
drop policy if exists "only own missions until game ends" on public.game_missions;
create policy "only own missions until game ends" on public.game_missions for select to authenticated using (
  owner_id=(select auth.uid()) or exists(select 1 from public.games g where g.id=game_id and g.status='finished' and public.is_game_member(g.id))
);
drop policy if exists "players see their requests" on public.mission_requests;
create policy "players see their requests" on public.mission_requests for select to authenticated using (requester_id=(select auth.uid()) or responder_id=(select auth.uid()));
revoke all on public.mission_catalog, public.game_missions, public.mission_requests from anon, authenticated;
grant select on public.mission_catalog, public.game_missions, public.mission_requests to authenticated;
revoke insert,update,delete on public.games,public.players from anon,authenticated;

create or replace function public.start_game()
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_game public.games; v_count integer; v_owner record; v_offset integer; v_i integer; v_target uuid; v_cat record;
begin
  select * into v_game from public.games where host_user_id=v_uid and status='waiting' for update;
  if v_game.id is null then raise exception 'Solo el anfitrión puede empezar esta sala.'; end if;
  select count(*) into v_count from public.players where game_id=v_game.id;
  if v_count < 3 or v_count > 15 then raise exception 'Para empezar hacen falta entre 3 y 15 agentes.'; end if;
  delete from public.game_missions where game_id=v_game.id;
  for v_owner in select user_id from public.players where game_id=v_game.id order by extensions.gen_random_bytes(4) loop
    v_offset := 1 + floor(random()*(v_count-1))::integer;
    for v_i in 1..v_game.mission_count loop
      select user_id into v_target from public.players where game_id=v_game.id and user_id<>v_owner.user_id
        order by (select count(*) from public.game_missions gm where gm.game_id=v_game.id and gm.owner_id=v_owner.user_id and gm.target_id=players.user_id), random() limit 1;
      select id,text_template into v_cat from public.mission_catalog c where enabled
        and not exists(select 1 from public.game_missions gm where gm.game_id=v_game.id and gm.owner_id=v_owner.user_id and gm.catalog_id=c.id)
        order by random() limit 1;
      if v_cat.id is null then raise exception 'No hay suficientes misiones activas.'; end if;
      insert into public.game_missions(game_id,owner_id,target_id,catalog_id,title)
        select v_game.id,v_owner.user_id,v_target,v_cat.id,replace(v_cat.text_template,'{o}',p.nickname) from public.players p where p.user_id=v_target;
    end loop;
  end loop;
  update public.players set points=0,change_used=false,last_seen_at=now() where game_id=v_game.id;
  update public.games set status='active' where id=v_game.id;
end $$;

create or replace function public.change_mission(p_mission_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_m public.game_missions; v_target uuid; v_cat record;
begin
  select gm.* into v_m from public.game_missions gm join public.games g on g.id=gm.game_id
   where gm.id=p_mission_id and gm.owner_id=v_uid and gm.status='active' and g.status='active' for update;
  if v_m.id is null then raise exception 'Esa misión ya no está disponible.'; end if;
  if exists(select 1 from public.players where user_id=v_uid and change_used) then raise exception 'Ya has usado tu cambio de misión.'; end if;
  if exists(select 1 from public.mission_requests where mission_id=v_m.id and status='pending') then raise exception 'Resuelve primero la solicitud pendiente.'; end if;
  select user_id into v_target from public.players where game_id=v_m.game_id and user_id<>v_uid order by random() limit 1;
  select id,text_template into v_cat from public.mission_catalog where enabled and id<>v_m.catalog_id order by random() limit 1;
  if v_cat.id is null then raise exception 'No hay otra misión disponible.'; end if;
  update public.game_missions set status='cancelled' where id=v_m.id;
  insert into public.game_missions(game_id,owner_id,target_id,catalog_id,title)
   select v_m.game_id,v_uid,v_target,v_cat.id,replace(v_cat.text_template,'{o}',p.nickname) from public.players p where p.user_id=v_target
   returning id into v_m.id;
  update public.players set change_used=true where user_id=v_uid;
  return jsonb_build_object('mission_id',v_m.id);
end $$;

create or replace function public.request_mission_confirmation(p_mission_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_m public.game_missions; v_id uuid;
begin
 select gm.* into v_m from public.game_missions gm join public.games g on g.id=gm.game_id where gm.id=p_mission_id and gm.owner_id=v_uid and gm.status='active' and g.status='active' for update;
 if v_m.id is null then raise exception 'Esa misión ya no está disponible.'; end if;
 if exists(select 1 from public.mission_requests where mission_id=v_m.id and status='pending') then raise exception 'Ya hay una confirmación pendiente.'; end if;
 insert into public.mission_requests(game_id,mission_id,kind,requester_id,responder_id) values(v_m.game_id,v_m.id,'fulfilled',v_uid,v_m.target_id) returning id into v_id;
 return v_id;
end $$;

create or replace function public.accuse_player(p_accused_id uuid,p_description text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_game_id uuid; v_m public.game_missions; v_id uuid; v_desc text:=trim(p_description);
begin
 if char_length(v_desc) not between 4 and 240 then raise exception 'Describe la sospecha con entre 4 y 240 caracteres.'; end if;
 if p_accused_id=v_uid then raise exception 'Elige a otra persona.'; end if;
 select p.game_id into v_game_id from public.players p where p.user_id=v_uid;
 if v_game_id is null then raise exception 'Ya no figuras en esa partida.'; end if;
 select gm.* into v_m from public.game_missions gm join public.games g on g.id=gm.game_id
   where gm.game_id=v_game_id and gm.owner_id=p_accused_id and gm.target_id=v_uid and gm.status='active' and g.status='active'
   and not exists(select 1 from public.mission_requests r where r.mission_id=gm.id and r.status='pending') order by gm.created_at limit 1 for update;
 if v_m.id is null then raise exception 'No hay una misión activa de esa persona dirigida a ti.'; end if;
 insert into public.mission_requests(game_id,mission_id,kind,requester_id,responder_id,description)
 values(v_game_id,v_m.id,'accusation',v_uid,p_accused_id,v_desc) returning id into v_id;
 return v_id;
end $$;

create or replace function public.respond_to_mission(p_request_id uuid,p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_r public.mission_requests; v_game public.games; v_result text;
begin
 select * into v_r from public.mission_requests where id=p_request_id and responder_id=v_uid and status='pending' for update;
 if v_r.id is null then raise exception 'La solicitud ya fue respondida o no te corresponde.'; end if;
 select * into v_game from public.games where id=v_r.game_id for update;
 if v_game.status<>'active' then raise exception 'La partida ya terminó; esta solicitud no puntúa.'; end if;
 if v_r.kind='fulfilled' then
   update public.mission_requests set status=case when p_accept then 'accepted' else 'rejected' end,responded_at=now() where id=v_r.id;
   if p_accept then
     update public.game_missions set status='completed' where id=v_r.mission_id and status='active';
     update public.players set points=points+1 where user_id=(select owner_id from public.game_missions where id=v_r.mission_id);
     v_result:='Punto concedido.';
   else v_result:='La misión sigue activa.'; end if;
 else
   update public.mission_requests set status=case when p_accept then 'accepted' else 'rejected' end,responded_at=now() where id=v_r.id;
   if p_accept then
     update public.game_missions set status='cancelled' where id=v_r.mission_id and status='active';
     v_result:='Sospecha acertada: la misión queda anulada.';
   else
     update public.players set points=points-1 where user_id=v_r.requester_id;
     v_result:='Sospecha fallida: quien acusa pierde un punto.';
   end if;
 end if;
 return jsonb_build_object('message',v_result);
end $$;

create or replace function public.finish_game() returns void language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_game_id uuid;
begin
 select id into v_game_id from public.games where host_user_id=v_uid and status='active' for update;
 if v_game_id is null then raise exception 'Solo el anfitrión puede cerrar una partida activa.'; end if;
 update public.mission_requests set status='rejected',responded_at=now() where game_id=v_game_id and status='pending';
 update public.games set status='finished' where id=v_game_id;
end $$;

create or replace function public.replay_game() returns void language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_game_id uuid;
begin
 select g.id into v_game_id from public.games g join public.players p on p.game_id=g.id where p.user_id=v_uid and g.status='finished' for update;
 if v_game_id is null then raise exception 'Solo los agentes de una partida terminada pueden volver a jugar.'; end if;
 delete from public.game_missions where game_id=v_game_id;
 delete from public.mission_requests where game_id=v_game_id;
 update public.players set points=0,change_used=false,last_seen_at=now() where game_id=v_game_id;
 update public.games set status='waiting',host_user_id=v_uid where id=v_game_id;
end $$;

create or replace function public.heartbeat() returns void language sql security definer set search_path='' as $$
 update public.players set last_seen_at=now() where user_id=(select auth.uid())
$$;

create or replace function public.claim_host() returns text language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_game public.games; v_next uuid;
begin
 select g.* into v_game from public.games g join public.players p on p.game_id=g.id where p.user_id=v_uid and g.status<>'finished' for update;
 if v_game.id is null then raise exception 'No estás en una sala activa.'; end if;
 if exists(select 1 from public.players where user_id=v_game.host_user_id and last_seen_at>now()-interval '90 seconds') then raise exception 'El anfitrión todavía está conectado.'; end if;
 select user_id into v_next from public.players where game_id=v_game.id and last_seen_at>now()-interval '90 seconds' order by joined_at limit 1;
 if v_next is null then raise exception 'Aún no hay otro agente conectado.'; end if;
 update public.games set host_user_id=v_next where id=v_game.id;
 return v_game.code;
end $$;

create or replace function public.purge_old_games() returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
 delete from public.games where created_at<now()-interval '30 days'; get diagnostics v_count=row_count; return v_count;
end $$;

-- If pg_cron is available in this Supabase project, schedule daily cleanup.
do $$
begin
  if exists(select 1 from pg_available_extensions where name='pg_cron') then
    begin
      execute 'create extension if not exists pg_cron with schema pg_catalog';
      execute 'select cron.unschedule(jobid) from cron.job where jobname = ''misiones-secretas-cleanup''';
      execute 'select cron.schedule(''misiones-secretas-cleanup'', ''17 3 * * *'', ''select public.purge_old_games();'')';
    exception when others then
      raise notice 'La limpieza automática diaria no se pudo programar: %', SQLERRM;
    end;
  end if;
end $$;

revoke all on function public.create_game(text,text,integer) from public;
revoke all on function public.join_game(text,text) from public;
revoke all on function public.kick_player(uuid) from public;
revoke all on function public.start_game() from public;
grant execute on function public.create_game(text,text,integer) to authenticated;
grant execute on function public.join_game(text,text) to authenticated;
grant execute on function public.kick_player(uuid) to authenticated;
grant execute on function public.start_game() to authenticated;
revoke all on function public.change_mission(uuid),public.request_mission_confirmation(uuid),public.accuse_player(uuid,text),public.respond_to_mission(uuid,boolean),public.finish_game(),public.replay_game(),public.heartbeat(),public.claim_host(),public.purge_old_games() from public,anon;
grant execute on function public.change_mission(uuid),public.request_mission_confirmation(uuid),public.accuse_player(uuid,text),public.respond_to_mission(uuid,boolean),public.finish_game(),public.replay_game(),public.heartbeat(),public.claim_host() to authenticated;
grant select on public.games, public.players to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='games') then
    alter publication supabase_realtime add table public.games;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='players') then
    alter publication supabase_realtime add table public.players;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='game_missions') then
    alter publication supabase_realtime add table public.game_missions;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='mission_requests') then
    alter publication supabase_realtime add table public.mission_requests;
  end if;
end $$;
