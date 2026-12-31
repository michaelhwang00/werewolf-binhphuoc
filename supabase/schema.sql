-- MA SÓI BÌNH PHƯỚC - bảng dữ liệu
-- Dán toàn bộ file này vào Supabase > SQL Editor rồi bấm Run. Chạy lại nhiều lần cũng không sao.
--
-- Trình duyệt KHÔNG đọc được các bảng này: chỉ hàm "masoi" (dùng khóa bí mật của máy chủ) mới đọc và ghi.
-- Nhờ vậy khóa công khai nằm trong trang web không lấy được vai của ai.

create table if not exists public.ms_rooms (
  code       text primary key check (code ~ '^[A-Z]{4}$'),
  rev        integer     not null default 1,   -- tăng 1 mỗi lần ghi, dùng để phát hiện hai người ghi cùng lúc
  state      jsonb       not null,
  updated_at timestamptz not null default now()
);

-- Ai đang mở trang (để biết chủ phòng có mất kết nối không)
create table if not exists public.ms_seen (
  code   text        not null references public.ms_rooms (code) on delete cascade,
  player text        not null,
  at     timestamptz not null default now(),
  primary key (code, player)
);

alter table public.ms_rooms enable row level security;
alter table public.ms_seen  enable row level security;
revoke all on public.ms_rooms, public.ms_seen from public, anon, authenticated;
grant select, insert, update, delete on public.ms_rooms, public.ms_seen to service_role;

-- Tạo phòng. Trả về false nếu mã đã có người dùng. Tiện thể xóa phòng bỏ không quá 12 giờ.
create or replace function public.ms_create(p_code text, p_state jsonb)
returns boolean language plpgsql set search_path = '' as $$
begin
  delete from public.ms_rooms where updated_at < now() - interval '12 hours';
  insert into public.ms_rooms (code, state) values (p_code, p_state) on conflict (code) do nothing;
  return found;
end $$;

create or replace function public.ms_load(p_code text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('rev', rev, 'state', state) from public.ms_rooms where code = p_code
$$;

-- Chỉ ghi khi chưa ai ghi trước mình. Nếu đã có người ghi trước thì trả về bản mới nhất để tính lại.
create or replace function public.ms_save(p_code text, p_rev integer, p_state jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.ms_rooms set state = p_state, rev = rev + 1, updated_at = now()
   where code = p_code and rev = p_rev;
  if found then return jsonb_build_object('ok', true); end if;
  return (select jsonb_build_object('ok', false, 'rev', rev, 'state', state) from public.ms_rooms where code = p_code);
end $$;

-- Điểm danh người đang mở trang, trả về phòng và danh sách người còn kết nối.
create or replace function public.ms_beat(p_code text, p_token text)
returns jsonb language plpgsql set search_path = '' as $$
begin
  insert into public.ms_seen (code, player)
  select r.code, p ->> 'id'
    from public.ms_rooms r, jsonb_array_elements(r.state -> 'players') p
   where r.code = p_code and p_token <> '' and p ->> 'token' = p_token
  on conflict (code, player) do update set at = now();
  return (
    select jsonb_build_object('rev', r.rev, 'state', r.state, 'seen', coalesce(
      (select jsonb_agg(s.player) from public.ms_seen s where s.code = r.code and s.at > now() - interval '55 seconds'), '[]'::jsonb))
    from public.ms_rooms r where r.code = p_code);
end $$;

revoke all on function public.ms_create(text, jsonb), public.ms_load(text), public.ms_save(text, integer, jsonb), public.ms_beat(text, text)
  from public, anon, authenticated;
grant execute on function public.ms_create(text, jsonb), public.ms_load(text), public.ms_save(text, integer, jsonb), public.ms_beat(text, text)
  to service_role;

notify pgrst, 'reload schema';
