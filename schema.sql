-- Gomoku Garden schema for Supabase.
-- Chạy toàn bộ trong Supabase Dashboard > SQL Editor.
-- Bảo mật: KHÔNG đưa service_role key vào frontend. Admin role chỉ được cấp từ SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  game_id text not null unique,
  avatar_url text,
  role text not null default 'user' check (role in ('user','admin')),
  score integer not null default 0 check (score >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  is_online boolean not null default false,
  in_match boolean not null default false,
  is_banned boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  room_code text unique,
  player_black uuid not null references public.profiles(id),
  player_white uuid references public.profiles(id),
  board jsonb not null default '[]'::jsonb,
  moves jsonb not null default '[]'::jsonb,
  turn smallint not null default 1 check (turn in (1,2)),
  status text not null default 'waiting' check (status in ('waiting','playing','finished','cancelled')),
  winner uuid references public.profiles(id),
  winning_cells jsonb not null default '[]'::jsonb,
  turn_deadline timestamptz,
  undo_counts jsonb not null default '{"1":2,"2":2}'::jsonb,
  draw_offer_by uuid references public.profiles(id),
  rematch_requested_by uuid references public.profiles(id),
  rematch_response text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists matches_waiting_idx on public.matches(status,created_at) where status='waiting';

create table if not exists public.room_invites (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  from_name text not null,
  from_game_id text not null,
  status text not null default 'pending' check(status in ('pending','accepted','declined','expired')),
  match_id uuid references public.matches(id),
  created_at timestamptz not null default now()
);
create index if not exists room_invites_to_user_idx on public.room_invites(to_user,status);

create table if not exists public.rematch_requests (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  from_user uuid not null references public.profiles(id),
  to_user uuid not null references public.profiles(id),
  status text not null default 'pending' check(status in ('pending','accepted','declined')),
  created_at timestamptz not null default now(),
  unique(match_id,from_user)
);

create table if not exists public.matchmaking_queue (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_match_player(p_match_id uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from matches m where m.id=p_match_id and auth.uid() in (m.player_black,m.player_white)); $$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from profiles p where p.id=auth.uid() and p.role='admin' and not p.is_banned); $$;

alter table public.profiles enable row level security;
alter table public.matches enable row level security;
alter table public.room_invites enable row level security;
alter table public.rematch_requests enable row level security;
alter table public.matchmaking_queue enable row level security;

drop policy if exists "profiles visible to signed in" on public.profiles;
create policy "profiles visible to signed in" on public.profiles for select to authenticated using (true);
drop policy if exists "profile owner update safe fields" on public.profiles;
create policy "profile owner update safe fields" on public.profiles for update to authenticated
using (id=auth.uid()) with check (id=auth.uid());

create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role or new.score is distinct from old.score
       or new.wins is distinct from old.wins or new.losses is distinct from old.losses
       or new.is_banned is distinct from old.is_banned
       then
      raise exception 'Không được phép sửa trường hệ thống của hồ sơ';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists protect_profile_fields_trigger on public.profiles;
create trigger protect_profile_fields_trigger before update on public.profiles
for each row execute procedure public.protect_profile_fields();
drop policy if exists "profile insert self" on public.profiles;
create policy "profile insert self" on public.profiles for insert to authenticated with check(id=auth.uid() and role='user');

drop policy if exists "match players read" on public.matches;
create policy "match players read" on public.matches for select to authenticated using(auth.uid() in (player_black,player_white) or status='waiting');
drop policy if exists "invite participants read" on public.room_invites;
create policy "invite participants read" on public.room_invites for select to authenticated using(auth.uid() in(from_user,to_user));
drop policy if exists "invite sender insert" on public.room_invites;
create policy "invite sender insert" on public.room_invites for insert to authenticated with check(from_user=auth.uid());
drop policy if exists "rematch participants read" on public.rematch_requests;
create policy "rematch participants read" on public.rematch_requests for select to authenticated using(auth.uid() in(from_user,to_user));
drop policy if exists "queue own rows" on public.matchmaking_queue;
create policy "queue own rows" on public.matchmaking_queue for select to authenticated using(user_id=auth.uid());

create or replace view public.leaderboard as
select id,full_name,game_id,score,wins,losses,avatar_url from public.profiles where not is_banned;

-- New auth user gets a profile. game_id from metadata must be unique.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  insert into public.profiles(id,email,full_name,game_id)
  values(new.id,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),lower(coalesce(new.raw_user_meta_data->>'game_id','@player_'||substr(new.id::text,1,8))))
  on conflict(id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.assert_active_user()
returns uuid language plpgsql security definer set search_path=public
as $$ declare uid uuid:=auth.uid(); begin
 if uid is null then raise exception 'Bạn cần đăng nhập'; end if;
 if exists(select 1 from profiles where id=uid and is_banned) then raise exception 'Tài khoản đã bị khóa'; end if;
 return uid;
end; $$;

create or replace function public.make_move(p_match_id uuid,p_row integer,p_col integer)
returns void language plpgsql security definer set search_path=public
as $$
declare uid uuid:=assert_active_user(); m matches%rowtype; b jsonb; mv jsonb; stone integer; rr integer; cc integer; dr integer; dc integer; n integer; cells jsonb:='[]'::jsonb; won boolean:=false; other uuid;
begin
 if p_row<0 or p_row>14 or p_col<0 or p_col>14 then raise exception 'Nước đi không hợp lệ'; end if;
 select * into m from matches where id=p_match_id for update;
 if not found or uid not in(m.player_black,m.player_white) then raise exception 'Không tìm thấy trận đấu'; end if;
 if m.status<>'playing' then raise exception 'Trận đấu không ở trạng thái đang chơi'; end if;
 if m.turn_deadline<now() then raise exception 'Đã hết thời gian lượt'; end if;
 stone:=case when uid=m.player_black then 1 else 2 end;
 if stone<>m.turn then raise exception 'Chưa đến lượt của bạn'; end if;
 b:=m.board;
 if jsonb_array_length(b)=0 then
   b:=(select jsonb_agg(to_jsonb(array_fill(0,ARRAY[15]))) from generate_series(1,15));
 end if;
 if (b->p_row->>p_col)::integer<>0 then raise exception 'Ô này đã có quân'; end if;
 b:=jsonb_set(b,array[p_row::text,p_col::text],to_jsonb(stone),false);
 mv:=m.moves||jsonb_build_array(jsonb_build_object('row',p_row,'col',p_col,'stone',stone,'user_id',uid,'at',now()));
 foreach dr in array array[0,1,1,1] loop
   null;
 end loop;
 -- Kiểm tra đủ 5 quân theo bốn hướng.
 for rr in 1..4 loop
   dr:=case rr when 1 then 0 when 2 then 1 when 3 then 1 else 1 end;
   dc:=case rr when 1 then 1 when 2 then 0 when 3 then 1 else -1 end;
   n:=1; cells:=jsonb_build_array(jsonb_build_array(p_row,p_col));
   for cc in 1..2 loop
     declare signv integer:=case cc when 1 then -1 else 1 end; x integer:=p_row+dr*(case cc when 1 then -1 else 1 end); y integer:=p_col+dc*(case cc when 1 then -1 else 1 end);
     begin
       while x between 0 and 14 and y between 0 and 14 and (b->x->>y)::integer=stone loop
         n:=n+1; cells:=cells||jsonb_build_array(jsonb_build_array(x,y)); x:=x+dr*(case cc when 1 then -1 else 1 end); y:=y+dc*(case cc when 1 then -1 else 1 end);
       end loop;
     end;
   end loop;
   if n>=5 then won:=true; exit; end if;
 end loop;
 other:=case when uid=m.player_black then m.player_white else m.player_black end;
 update matches set board=b,moves=mv,turn=case when stone=1 then 2 else 1 end,
   status=case when won then 'finished' else 'playing' end,
   winner=case when won then uid else null end,
   winning_cells=case when won then cells else '[]'::jsonb end,
   turn_deadline=case when won then null else now()+interval '45 seconds' end,
   finished_at=case when won then now() else null end
 where id=p_match_id;
 if won then
   update profiles set score=score+10,wins=wins+1,in_match=false where id=uid;
   update profiles set losses=losses+1,in_match=false where id=other;
 end if;
end; $$;

create or replace function public.expire_turn(p_match_id uuid)
returns void language plpgsql security definer set search_path=public
as $$ declare m matches%rowtype; begin
 select * into m from matches where id=p_match_id for update;
 if m.status='playing' and m.turn_deadline<=now() then
   update matches set turn=case when turn=1 then 2 else 1 end,turn_deadline=now()+interval '45 seconds' where id=p_match_id;
 end if;
end; $$;

create or replace function public.create_game_room()
returns jsonb language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); code text; mid uuid; begin
 if exists(select 1 from profiles where id=uid and in_match) then raise exception 'Bạn đang ở trong trận đấu'; end if;
 loop code:=upper(substr(encode(gen_random_bytes(8),'hex'),1,6)); exit when not exists(select 1 from matches where room_code=code and status='waiting'); end loop;
 insert into matches(room_code,player_black,board) values(code,uid,(select jsonb_agg(to_jsonb(array_fill(0,ARRAY[15]))) from generate_series(1,15))) returning id into mid;
 update profiles set in_match=true where id=uid;
 return jsonb_build_object('match_id',mid,'code',code);
end; $$;

create or replace function public.join_game_room(p_code text)
returns jsonb language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); m matches%rowtype; begin
 select * into m from matches where room_code=upper(p_code) and status='waiting' for update;
 if not found then raise exception 'Không tìm thấy phòng hoặc phòng đã đủ người'; end if;
 if m.player_black=uid then raise exception 'Bạn không thể vào phòng của chính mình'; end if;
 update matches set player_white=uid,status='playing',turn=1,started_at=now(),turn_deadline=now()+interval '45 seconds' where id=m.id;
 update profiles set in_match=true where id in(m.player_black,uid);
 return jsonb_build_object('match_id',m.id);
end; $$;

create or replace function public.join_matchmaking()
returns jsonb language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); other uuid; mid uuid; begin
 delete from matchmaking_queue where created_at<now()-interval '3 minutes';
 select user_id into other from matchmaking_queue where user_id<>uid order by created_at for update skip locked limit 1;
 if other is null then
   insert into matchmaking_queue(user_id) values(uid) on conflict(user_id) do update set created_at=now();
   return jsonb_build_object('status','searching');
 end if;
 delete from matchmaking_queue where user_id in(uid,other);
 insert into matches(player_black,player_white,status,board,turn_deadline,started_at)
 values(other,uid,'playing',(select jsonb_agg(to_jsonb(array_fill(0,ARRAY[15]))) from generate_series(1,15)),now()+interval '45 seconds',now())
 returning id into mid;
 update profiles set in_match=true where id in(uid,other);
 return jsonb_build_object('match_id',mid);
end; $$;

create or replace function public.send_game_invite(p_target_id uuid)
returns uuid language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); iid uuid; me profiles%rowtype; target profiles%rowtype; begin
 select * into me from profiles where id=uid; select * into target from profiles where id=p_target_id;
 if target.id is null or not target.is_online or target.in_match or target.is_banned then raise exception 'Người chơi hiện không thể nhận lời mời'; end if;
 insert into room_invites(from_user,to_user,from_name,from_game_id) values(uid,p_target_id,me.full_name,me.game_id) returning id into iid;
 return iid;
end; $$;

create or replace function public.respond_game_invite(p_invite_id uuid,p_accept boolean)
returns jsonb language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); inv room_invites%rowtype; mid uuid; begin
 select * into inv from room_invites where id=p_invite_id and to_user=uid and status='pending' for update;
 if not found then raise exception 'Lời mời không còn hiệu lực'; end if;
 if not p_accept then update room_invites set status='declined' where id=p_invite_id; return '{}'::jsonb; end if;
 insert into matches(player_black,player_white,status,board,turn_deadline,started_at)
 values(inv.from_user,uid,'playing',(select jsonb_agg(to_jsonb(array_fill(0,ARRAY[15]))) from generate_series(1,15)),now()+interval '45 seconds',now()) returning id into mid;
 update room_invites set status='accepted',match_id=mid where id=p_invite_id;
 update profiles set in_match=true where id in(inv.from_user,uid);
 return jsonb_build_object('match_id',mid);
end; $$;

create or replace function public.set_presence(p_online boolean)
returns void language plpgsql security definer set search_path=public
as $$ begin update profiles set is_online=p_online where id=assert_active_user(); end; $$;

create or replace function public.undo_move(p_match_id uuid)
returns void language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); m matches%rowtype; stone integer; cnt integer; last_move jsonb; b jsonb; begin
 select * into m from matches where id=p_match_id for update;
 if uid not in(m.player_black,m.player_white) or m.status<>'playing' then raise exception 'Không thể hoàn tác'; end if;
 stone:=case when uid=m.player_black then 1 else 2 end;
 cnt:=coalesce((m.undo_counts->>stone::text)::integer,0);
 if cnt<=0 then raise exception 'Bạn đã hết lượt hoàn tác'; end if;
 if jsonb_array_length(m.moves)=0 then raise exception 'Không có nước đi để hoàn tác'; end if;
 last_move:=m.moves->(jsonb_array_length(m.moves)-1);
 if (last_move->>'user_id')::uuid<>uid then raise exception 'Chỉ được hoàn tác nước đi gần nhất của bạn'; end if;
 b:=m.board;
 b:=jsonb_set(b,array[(last_move->>'row'),(last_move->>'col')],to_jsonb(0),false);
 update matches set board=b,moves=m.moves-(jsonb_array_length(m.moves)-1),turn=stone,undo_counts=jsonb_set(m.undo_counts,array[stone::text],to_jsonb(cnt-1)),turn_deadline=now()+interval '45 seconds' where id=p_match_id;
end; $$;

create or replace function public.resign_match(p_match_id uuid)
returns void language plpgsql security definer set search_path=public
as $$ declare uid uuid:=assert_active_user(); m matches%rowtype; other uuid; begin
 select * into m from matches where id=p_match_id for update;
 if uid not in(m.player_black,m.player_white) or m.status<>'playing' then raise exception 'Không thể xin thua'; end if;
 other:=case when uid=m.player_black then m.player_white else m.player_black end;
 update matches set status='finished',winner=other,finished_at=now(),turn_deadline=null where id=p_match_id;
 update profiles set losses=losses+1,in_match=false where id=uid;
 update profiles set wins=wins+1,score=score+10,in_match=false where id=other;
end; $$;

create or replace function public.offer_draw(p_match_id uuid)
returns void language plpgsql security definer set search_path=public
as $$ begin if not is_match_player(p_match_id) then raise exception 'Không có quyền'; end if; update matches set draw_offer_by=auth.uid() where id=p_match_id and status='playing'; end; $$;
create or replace function public.respond_draw(p_match_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path=public
as $$ declare m matches%rowtype; begin select * into m from matches where id=p_match_id for update; if not is_match_player(p_match_id) or m.draw_offer_by is null or m.draw_offer_by=auth.uid() then raise exception 'Không có yêu cầu hòa'; end if; if p_accept then update matches set status='finished',winner=null,finished_at=now(),turn_deadline=null where id=p_match_id; update profiles set in_match=false where id in(m.player_black,m.player_white); else update matches set draw_offer_by=null where id=p_match_id; end if; end; $$;

create or replace function public.request_rematch(p_match_id uuid)
returns void language plpgsql security definer set search_path=public
as $$ declare m matches%rowtype; other uuid; begin select * into m from matches where id=p_match_id for update; if not is_match_player(p_match_id) or m.status<>'finished' then raise exception 'Trận đấu chưa kết thúc'; end if; other:=case when auth.uid()=m.player_black then m.player_white else m.player_black end; update matches set rematch_requested_by=auth.uid(),rematch_response='pending' where id=p_match_id; insert into rematch_requests(match_id,from_user,to_user) values(p_match_id,auth.uid(),other) on conflict(match_id,from_user) do update set status='pending',created_at=now(); end; $$;
create or replace function public.respond_rematch(p_match_id uuid,p_accept boolean)
returns void language plpgsql security definer set search_path=public
as $$ declare m matches%rowtype; new_id uuid; begin select * into m from matches where id=p_match_id for update; if not is_match_player(p_match_id) or m.rematch_requested_by=auth.uid() then raise exception 'Không có yêu cầu đấu lại'; end if; update rematch_requests set status=case when p_accept then 'accepted' else 'declined' end where match_id=p_match_id and status='pending'; if p_accept then insert into matches(player_black,player_white,status,board,turn_deadline,started_at) values(m.player_black,m.player_white,'playing',(select jsonb_agg(to_jsonb(array_fill(0,ARRAY[15]))) from generate_series(1,15)),now()+interval '45 seconds',now()) returning id into new_id; update profiles set in_match=true where id in(m.player_black,m.player_white); update matches set rematch_response='accepted' where id=p_match_id; else update matches set rematch_response='declined' where id=p_match_id; end if; end; $$;

create or replace function public.admin_set_ban(p_user_id uuid,p_banned boolean)
returns void language plpgsql security definer set search_path=public
as $$ begin if not is_admin() then raise exception 'Chỉ admin'; end if; update profiles set is_banned=p_banned,is_online=case when p_banned then false else is_online end where id=p_user_id and id<>auth.uid(); end; $$;
create or replace function public.admin_adjust_stats(p_user_id uuid,p_score integer,p_wins integer,p_losses integer)
returns void language plpgsql security definer set search_path=public
as $$ begin if not is_admin() then raise exception 'Chỉ admin'; end if; if least(p_score,p_wins,p_losses)<0 then raise exception 'Giá trị không được âm'; end if; update profiles set score=p_score,wins=p_wins,losses=p_losses where id=p_user_id; end; $$;
create or replace function public.admin_set_role(p_user_id uuid,p_role text)
returns void language plpgsql security definer set search_path=public
as $$ begin if not is_admin() then raise exception 'Chỉ admin'; end if; if p_role not in('admin','user') then raise exception 'Role không hợp lệ'; end if; update profiles set role=p_role where id=p_user_id and id<>auth.uid(); end; $$;

-- Storage: tạo bucket avatars (public) trong Dashboard > Storage hoặc chạy:
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('avatars','avatars',true,3145728,array['image/png','image/jpeg','image/webp'])
on conflict(id) do nothing;
drop policy if exists "avatar owner upload" on storage.objects;
create policy "avatar owner upload" on storage.objects for insert to authenticated
with check(bucket_id='avatars' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists "avatar public read" on storage.objects;
create policy "avatar public read" on storage.objects for select to public using(bucket_id='avatars');

-- Bật Realtime cho matches và room_invites trong Database > Replication nếu chưa bật.
-- Cấp admin lần đầu thủ công trong SQL Editor:
-- update public.profiles set role='admin' where email='email-cua-ban@example.com';

-- Giới hạn quyền gọi các hàm SECURITY DEFINER cho người đã đăng nhập.
revoke all on function public.make_move(uuid,integer,integer) from public;
grant execute on function public.make_move(uuid,integer,integer) to authenticated;
revoke all on function public.create_game_room() from public;
grant execute on function public.create_game_room() to authenticated;
revoke all on function public.join_game_room(text) from public;
grant execute on function public.join_game_room(text) to authenticated;
revoke all on function public.join_matchmaking() from public;
grant execute on function public.join_matchmaking() to authenticated;
