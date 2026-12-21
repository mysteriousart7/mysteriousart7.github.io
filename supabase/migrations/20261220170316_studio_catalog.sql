-- Only the studio Edge Function and trusted admin tools use these tables.
-- The web client has no direct table grants, including for signed-in users.
create table public.studio_artists (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text not null check (char_length(btrim(name)) between 1 and 50),
  active boolean not null default true,
  profile jsonb not null default '{}'::jsonb check (jsonb_typeof(profile) = 'object'),
  version integer not null default 1 check (version > 0),
  constraint owner_active check (id <> 'yuqi' or active)
);
create unique index studio_artists_display_name on public.studio_artists (lower(btrim(name)));

create table public.studio_accounts (
  artist_id text primary key references public.studio_artists(id),
  user_id uuid unique not null references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9][a-z0-9._-]{1,31}$'
    and username not like '%..%' and right(username, 1) <> '.'),
  role text not null default 'artist' check (role in ('artist', 'admin')),
  constraint sole_admin check ((artist_id = 'yuqi' and username = 'admin' and role = 'admin')
    or (artist_id <> 'yuqi' and username not in ('admin', 'yuqi') and role = 'artist')),
  constraint reserved_usernames check (username not in ('zhimo', 'uu', 'muheng') or username = artist_id)
);

create table public.studio_works (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  artist_id text not null references public.studio_artists(id),
  kind text not null check (kind in ('photo', 'design')),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived', 'trash')),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  sort_order bigint not null default 0,
  version integer not null default 1 check (version > 0)
);
create index studio_works_by_artist on public.studio_works (artist_id, sort_order, id);
create index studio_works_public on public.studio_works (sort_order, id) where status = 'published';

alter table public.studio_artists enable row level security;
alter table public.studio_accounts enable row level security;
alter table public.studio_works enable row level security;
revoke all on public.studio_artists, public.studio_accounts, public.studio_works from public, anon, authenticated;
grant select, insert, update, delete on public.studio_artists, public.studio_accounts, public.studio_works to service_role;

-- config.toml mirrors this private bucket. config push only handles project
-- settings on this CLI, so provision the hosted bucket as part of this migration.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-media', 'studio-media', false, 20971520, array['image/jpeg','image/webp']);

-- Initial snapshot of the already-public HTML only. No local accounts, uploaded
-- media or private records. Do not infer new consent from prior publication.
insert into public.studio_artists (id, name, active, profile) values
  ('zhimo', '之墨', true, '{"avatar":"/images/zhimo/portrait.jpg","bio":"在之墨的作品里，一片银杏可以从肩头落向手腕，一道墨痕也可以顺着臂弯，转成鹿的轮廓。\n\n之墨用浓墨勾出山脊与兽形，将石青、赭金和淡朱留给山间的月色、秋叶与花瓣。手臂转动时，藏在另一侧的景致才慢慢显出来。","englishName":"","city":"","specialty":"","instagram":"","xiaohongshu":"","available":true}'::jsonb),
  ('uu', 'UU', true, '{"avatar":"","bio":"","englishName":"","city":"","specialty":"","instagram":"","xiaohongshu":"","available":true}'::jsonb),
  ('muheng', '目恒', true, '{"avatar":"","bio":"","englishName":"","city":"","specialty":"","instagram":"","xiaohongshu":"","available":true}'::jsonb),
  ('yuqi', '与栖', true, '{"avatar":"","bio":"","englishName":"","city":"","specialty":"","instagram":"","xiaohongshu":"","available":true}'::jsonb);

insert into public.studio_works (id, artist_id, kind, status, sort_order, content) values
  ('seed-6DC515BA', 'zhimo', 'photo', 'published', 0, '{"title":"墨鹿流金","description":"黑金鹿首与流动的墨纹绕过臂弯，点缀几朵金色小花。","placement":"臂弯","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/photos/mo-lu-liu-jin.jpeg","thumb":"/assets/previews/ae695175589c-320.webp","srcset":"/assets/previews/ae695175589c-320.webp 320w, /assets/previews/ae695175589c-480.webp 480w, /assets/previews/ae695175589c-640.webp 640w","width":1355,"height":2318}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-1C2F4BEC', 'zhimo', 'photo', 'published', 1, '{"title":"银杏知秋","description":"橙黄的银杏叶和深色叶影沿着前臂交叠。","placement":"前臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/photos/yin-xing-zhi-qiu.jpeg","thumb":"/assets/previews/4f75ff9eeaa8-320.webp","srcset":"/assets/previews/4f75ff9eeaa8-320.webp 320w, /assets/previews/4f75ff9eeaa8-480.webp 480w, /assets/previews/4f75ff9eeaa8-640.webp 640w","width":1448,"height":2172}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-EF62D09B', 'zhimo', 'photo', 'published', 2, '{"title":"花间","description":"粉橘色花朵、青绿枝叶与纤细的水纹沿手臂垂落。","placement":"手臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/photos/hua-jian.jpeg","thumb":"/assets/previews/81e0f30d4595-320.webp","srcset":"/assets/previews/81e0f30d4595-320.webp 320w, /assets/previews/81e0f30d4595-480.webp 480w, /assets/previews/81e0f30d4595-640.webp 640w","width":1367,"height":3066}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-AF8412B2', 'zhimo', 'photo', 'published', 3, '{"title":"观照","description":"一枚金色眼形圆纹，与小腿上的黑色曲纹彼此呼应。","placement":"小腿","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/photos/guan-zhao.jpeg","thumb":"/assets/previews/65b592f7d999-320.webp","srcset":"/assets/previews/65b592f7d999-320.webp 320w, /assets/previews/65b592f7d999-480.webp 480w, /assets/previews/65b592f7d999-640.webp 640w","width":1705,"height":2048}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-10ED5F46', 'zhimo', 'design', 'published', 4, '{"title":"金秋瑞兽","description":"瑞兽昂首，金色银杏从肩头一路散落至手腕。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/jin-qiu-rui-shou.jpeg","thumb":"/assets/previews/cde84f7f2669-320.webp","srcset":"/assets/previews/cde84f7f2669-320.webp 320w, /assets/previews/cde84f7f2669-480.webp 480w, /assets/previews/cde84f7f2669-640.webp 640w","width":2767,"height":4096}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-F98B963B', 'zhimo', 'design', 'published', 5, '{"title":"月涌青山","description":"一轮圆月悬在青绿的山峦之上，白浪沿手臂翻卷。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/yue-yong-qing-shan.jpeg","thumb":"/assets/previews/912a146f73dd-320.webp","srcset":"/assets/previews/912a146f73dd-320.webp 320w, /assets/previews/912a146f73dd-480.webp 480w, /assets/previews/912a146f73dd-640.webp 640w","width":2767,"height":4096}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-91EBC7F8', 'zhimo', 'design', 'published', 6, '{"title":"苍龙游云","description":"龙身盘绕手臂，青色云纹与橙红枫叶穿插其间。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/cang-long-you-yun.jpeg","thumb":"/assets/previews/598f26913c16-320.webp","srcset":"/assets/previews/598f26913c16-320.webp 320w, /assets/previews/598f26913c16-480.webp 480w, /assets/previews/598f26913c16-640.webp 640w","width":2767,"height":4096}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-3CA9B6D8', 'zhimo', 'design', 'published', 7, '{"title":"林间飞白","description":"深色臂纹间留出几道弧线，白色小花与绿叶点缀其中。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/lin-jian-fei-bai.jpeg","thumb":"/assets/previews/15d30b3f9bd3-320.webp","srcset":"/assets/previews/15d30b3f9bd3-320.webp 320w, /assets/previews/15d30b3f9bd3-480.webp 480w, /assets/previews/15d30b3f9bd3-640.webp 640w","width":2069,"height":3350}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-CC1FCDAD', 'zhimo', 'design', 'published', 8, '{"title":"金风","description":"金黄的银杏叶与纤长的弧线交错，环绕整条手臂。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/jin-feng.jpeg","thumb":"/assets/previews/d9be03fb946a-320.webp","srcset":"/assets/previews/d9be03fb946a-320.webp 320w, /assets/previews/d9be03fb946a-480.webp 480w, /assets/previews/d9be03fb946a-640.webp 640w","width":2069,"height":3350}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-2CF18A00', 'zhimo', 'design', 'published', 9, '{"title":"秋潮","description":"金棕色落叶随浅绿的浪头，穿过几道粉褐色弧线。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/qiu-chao.jpeg","thumb":"/assets/previews/8b1231798f4c-320.webp","srcset":"/assets/previews/8b1231798f4c-320.webp 320w, /assets/previews/8b1231798f4c-480.webp 480w, /assets/previews/8b1231798f4c-640.webp 640w","width":2767,"height":4096}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-57432DFD', 'zhimo', 'design', 'published', 10, '{"title":"叠翠","description":"朱红与青绿的山形层层起伏，肩头散落浅色的花叶。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/die-cui.jpeg","thumb":"/assets/previews/6aaeb31ca9ff-320.webp","srcset":"/assets/previews/6aaeb31ca9ff-320.webp 320w, /assets/previews/6aaeb31ca9ff-480.webp 480w, /assets/previews/6aaeb31ca9ff-640.webp 640w","width":2767,"height":4096}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-CBBDDB8C', 'zhimo', 'design', 'published', 11, '{"title":"青杏","description":"青绿的银杏与赭红色块交错，弯曲的浅色细线贯穿手臂。","placement":"花臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/qing-xing.jpeg","thumb":"/assets/previews/2b13c53894a9-320.webp","srcset":"/assets/previews/2b13c53894a9-320.webp 320w, /assets/previews/2b13c53894a9-480.webp 480w, /assets/previews/2b13c53894a9-640.webp 640w","width":2767,"height":4096}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-3334AEE2', 'zhimo', 'design', 'published', 12, '{"title":"狂草","description":"大幅书法覆在金棕色泼墨上，墨迹向前臂延伸。","placement":"手臂","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/kuang-cao.jpeg","thumb":"/assets/previews/dcdd6b65f67a-320.webp","srcset":"/assets/previews/dcdd6b65f67a-320.webp 320w, /assets/previews/dcdd6b65f67a-480.webp 480w, /assets/previews/dcdd6b65f67a-640.webp 640w","width":1079,"height":1598}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now())),
  ('seed-59FB2C41', 'zhimo', 'design', 'published', 13, '{"title":"离相","description":"舒展的黑色笔触、眼形图案和字母在胸前横向铺开。","placement":"前胸","style":"","color":"","size":"","date":"","featured":false,"consent":false,"image":"/images/zhimo/designs/li-xiang.jpeg","thumb":"/assets/previews/7f82b617c06d-320.webp","srcset":"/assets/previews/7f82b617c06d-320.webp 320w, /assets/previews/7f82b617c06d-480.webp 480w, /assets/previews/7f82b617c06d-640.webp 640w","width":1080,"height":1080}'::jsonb || jsonb_build_object('createdAt', now(), 'updatedAt', now()));
