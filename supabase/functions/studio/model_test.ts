import {
  type Account, type Artist, type Work, InputError, admin, editProfile, editWork,
  passwordOf, profileView, usernameOf, workView,
} from './model.ts';
import { type CoverRow, coverSource, coverView, galleryView, media } from './media.ts';

const owner: Account = { artist_id: 'yuqi', role: 'admin', username: 'admin' };
const artist: Account = { artist_id: 'zhimo', role: 'artist', username: 'zhimo' };
const row: Artist = {
  id: artist.artist_id, name: '之墨', active: true, version: 1,
  profile: { bio: '西安', avatar: '', email: 'private', role: 'admin' },
};
const photo: Work = {
  id: 'one', artist_id: artist.artist_id, kind: 'photo', status: 'draft', version: 1,
  content: { title: '实拍', description: '简介', placement: '手臂', image: '/images/1.jpg', consent: false },
};

function assert(value: unknown) {
  if (!value) throw new Error('断言失败');
}

function rejects(status: number, action: () => unknown) {
  try {
    action();
  } catch (error) {
    if (error instanceof InputError && error.status === status) return;
    throw error;
  }
  throw new Error('应拒绝此操作');
}

Deno.test('只有与栖的绑定账号能管理其他人，任何人都不能自行授予权限', () => {
  assert(admin(owner));
  assert(!admin({ ...owner, username: 'yuqi' }));
  assert(!admin({ ...owner, artist_id: 'zhimo' }));
  assert(!admin({ ...owner, role: 'artist' }));
  assert(!admin({ ...artist, role: 'admin' }));
  rejects(403, () => editProfile(row, { role: 'admin' }, artist));
  rejects(403, () => editProfile(row, { active: false }, artist));
  rejects(403, () => editProfile({ ...row, id: 'yuqi' }, { active: false }, owner));
  assert(editProfile(row, { active: false }, owner).active === false);
  rejects(403, () => editWork(null, { artistId: 'yuqi' }, artist));
  rejects(403, () => editWork(photo, { artistId: 'yuqi' }, owner));
});

Deno.test('公开数据只列出展示字段，更新表单不能覆盖存储路径', () => {
  const view = profileView(row);
  assert(view.bio === '西安' && !('email' in view || 'role' in view || 'active' in view));
  assert(!('consent' in workView(photo, false)));
  assert(workView(photo, true).consent === false);
  assert(editWork(photo, { image: 'storage:other' }, artist).content.image === photo.content.image);
  rejects(403, () => editProfile(row, { avatar: 'storage:other' }, artist));
});

Deno.test('发布实拍需要展示授权，回收站作品需要先恢复草稿', () => {
  const publish = { status: 'published', consent: 'true' };
  rejects(400, () => editWork(photo, { status: 'published' }, artist));
  rejects(400, () => editWork(photo, { ...publish, placement: '' }, artist));
  rejects(400, () => editWork(photo, { ...publish, date: '2025-02-29' }, artist));
  rejects(400, () => editWork({ ...photo, status: 'trash' }, publish, artist));
  assert(editWork(photo, publish, artist).status === 'published');
  assert(editWork(photo, { status: 'published', kind: 'design' }, artist).status === 'published');
});

Deno.test('用户名兼容内部登录标识，密码需确认一致', () => {
  assert(usernameOf(' Xu_1.A-2 ') === 'xu_1.a-2');
  for (const name of ['_', 'foo..bar', 'foo.', 'a@example.org']) rejects(400, () => usernameOf(name));
  rejects(400, () => passwordOf({ password: 'a'.repeat(7) }));
  rejects(400, () => passwordOf({ password: 'a'.repeat(8), confirm: 'b'.repeat(8) }));
});

const folder = '11223344-5555-4666-8777-888888888888';
const ref = 'storage:' + folder + '/';
const baseUrl = 'https://example.supabase.co';
const published: CoverRow = {
  ...photo, status: 'published', artist: row,
  content: { ...photo.content, image: ref + 'full.jpg', thumb: ref + 'thumb.jpg', consent: true,
    cover: ref + 'cover.webp', coverSmall: ref + 'cover-small.jpg' },
};

Deno.test('首页只提供之墨已发布实拍的封面，不暴露存储路径或签名原图', () => {
  const view = coverView(published, baseUrl);
  const base = baseUrl + '/functions/v1/studio/covers/one/';
  assert(view?.image === base + 'large?v=' + folder && 'small' in view && view.small === base + 'small?v=' + folder);
  assert(view?.artist === row.name && !JSON.stringify(view).includes('storage:'));
  assert(!('cover' in workView({ ...published, version: 1 }, true)));
  const image = '/images/zhimo/photos/hua-jian.jpeg';
  assert(coverView({ ...published, content: { image } }, baseUrl)?.image === image);
  for (const patch of [{ kind: 'design' }, { status: 'draft' }, { status: 'archived' }, { status: 'trash' },
    { artist: { ...row, active: false } }, { artist_id: 'other' },
    { artist_id: 'yuqi', artist: { id: 'yuqi', name: '与栖', active: true } }]) {
    assert(coverView({ ...published, ...patch }, baseUrl) === null);
  }
});

Deno.test('作品页与纹身师页使用固定版本链接，保留静态缩略图，清单不包含私有路径或过期签名', () => {
  const local = { image: '/images/zhimo/photos/hua-jian.jpeg', thumb: '/assets/previews/abc-320.webp',
    srcset: '/assets/previews/abc-320.webp 320w, /assets/previews/abc-480.webp 480w' };
  const cloud = workView({ ...published, version: 1 }, false);
  const { works, artists } = galleryView([
    { id: 'zhimo', avatar: '/images/zhimo/portrait.jpg' }, { id: 'yuqi', avatar: ref + 'avatar.webp' },
    { id: 'other', avatar: ref + 'full.jpg' },
  ], [
    local, { ...cloud, srcset: 'storage:bad' }, { image: 'https://example.test/?token=private' },
    { ...cloud, thumb: 'storage:00000000-5555-4666-8777-888888888888/thumb.jpg' },
  ], baseUrl);
  assert(works.length === 2 && works[0].srcset === local.srcset && works[0].image === local.image && works[0].thumb === local.thumb);
  const base = baseUrl + '/functions/v1/studio/gallery/';
  assert(works[1].image === base + 'work/one/full?v=' + folder && works[1].thumb === base + 'work/one/thumb?v=' + folder);
  assert(works[1].srcset === '' && artists[0].avatar === '/images/zhimo/portrait.jpg' && artists[2].avatar === '');
  assert(artists[1].avatar === base + 'artist/yuqi/avatar?v=' + folder);
  assert(!/storage:|token=/.test(JSON.stringify({ works, artists })));
});

Deno.test('读取原图、缩略图和 WebP 头像时检查发布状态、纹身师和版本，拒绝旧链接', async () => {
  const downloads: string[] = [];
  const files = media({ storage: { from: () => ({
    download(path: string) {
      downloads.push(path);
      return { asStream: () => ({ data: new Blob(['image']).stream(), error: null }) };
    },
  }) } } as unknown as Parameters<typeof media>[0]);
  const headers = new Headers({ 'cache-control': 'no-store' });
  const artist = { id: 'yuqi', name: '与栖', active: true, profile: { avatar: ref + 'avatar.webp' } };
  const item = { ...published, artist_id: artist.id, artist };
  for (const size of ['full', 'thumb'] as const) {
    const response = await files.streamWork(item, size, folder, headers);
    assert(response.status === 200 && response.headers.get('content-type') === 'image/jpeg');
    assert(await response.text() === 'image');
    for (const bad of [undefined, { ...item, artist_id: 'uu' }, { ...item, status: 'draft' },
      { ...item, artist: { ...artist, active: false } }, { ...item, content: { ...item.content, thumb: ref + 'full.jpg' } }]) {
      await rejectsAsync(404, () => files.streamWork(bad, size, folder, headers));
    }
    await rejectsAsync(404, () => files.streamWork(item, size, null, headers));
    await rejectsAsync(404, () => files.streamWork(item, size, folder + '/../other', headers));
  }
  const avatar = await files.streamAvatar(artist, folder, headers);
  assert(avatar.headers.get('content-type') === 'image/webp' && avatar.headers.get('cache-control') === 'public, max-age=300');
  for (const bad of [null, { ...artist, active: false }, { ...artist, profile: { avatar: ref + 'thumb.jpg' } }]) {
    await rejectsAsync(404, () => files.streamAvatar(bad, folder, headers));
  }
  await rejectsAsync(404, () => files.streamAvatar(artist, 'wrong', headers));
  await rejectsAsync(404, () => files.streamCover(item, 'small', headers));
  assert(downloads.join(',') === folder + '/full.jpg,' + folder + '/thumb.jpg,' + folder + '/avatar.webp');
});

Deno.test('缺封面时只回退到同一作品的缩略图，不能请求原图或跨目录读取', async () => {
  const content = { ...published.content, cover: ref + 'full.jpg',
    coverSmall: 'storage:00000000-5555-4666-8777-888888888888/cover-small.webp' };
  const source = coverSource({ ...published, content });
  assert(source?.small === folder + '/thumb.jpg' && source.large === source.small);
  assert(coverSource({ ...published, content: { ...content, thumb: ref + '../thumb.jpg' } }) === null);
  const downloads: string[] = [];
  const files = media({ storage: { from: () => ({
    download(path: string) {
      downloads.push(path);
      return { asStream: () => ({ data: new Blob(['image']).stream(), error: null }) };
    },
  }) } } as unknown as Parameters<typeof media>[0]);
  const headers = new Headers({ 'cache-control': 'no-store', 'access-control-allow-origin': 'https://ma-tattoo.com' });
  for (const size of ['small', 'large'] as const) {
    const response = await files.streamCover(published, size, headers);
    assert(await response.text() === 'image');
    assert(response.headers.get('content-type') === (size === 'small' ? 'image/jpeg' : 'image/webp'));
    assert(response.headers.get('cache-control') === 'public, max-age=300');
    assert(response.headers.get('access-control-allow-origin') === 'https://ma-tattoo.com');
  }
  for (const work of [undefined, { ...published, status: 'draft' },
    { ...published, content: { image: '/images/zhimo/photos/seed.jpg' } }]) {
    await rejectsAsync(404, () => files.streamCover(work, 'large', headers));
  }
  assert(downloads.join(',') === folder + '/cover-small.jpg,' + folder + '/cover.webp');
  assert(headers.get('cache-control') === 'no-store');
});

async function rejectsAsync(status: number, action: () => Promise<unknown>) {
  try { await action(); } catch (error) {
    if (error instanceof InputError && error.status === status) return;
    throw error;
  }
  throw new Error('应拒绝此操作');
}

Deno.test('换图清空旧封面，校验尺寸后上传，任一失败清理本次已上传文件', async () => {
  const objects = new Set<string>();
  let fail = false;
  const files = media({ storage: { from: () => ({
    upload(path: string) {
      if (fail && path.endsWith('/cover.jpg')) return { error: true };
      objects.add(path);
      return { error: null };
    },
    remove(paths: string[]) {
      for (const path of paths) objects.delete(path);
      return { error: null };
    },
  }) } } as unknown as Parameters<typeof media>[0]);
  // Minimal JPEG frame header used by the dimension checks.
  const jpeg = (width: number) => new Blob([
    new Uint8Array([255, 216, 255, 192, 0, 8, 8, 0, 1, width >> 8, width & 255, 1]),
  ], { type: 'image/jpeg' });
  const pair = { file: jpeg(3200), width: 3200, height: 1, thumb: jpeg(640) };
  const all = { ...pair, coverSmall: jpeg(1440), cover: jpeg(2400) };
  await rejectsAsync(400, () => files.work({ ...all, coverSmall: jpeg(1441) }));
  await rejectsAsync(400, () => files.work({ ...all, cover: jpeg(2401) }));
  await rejectsAsync(400, () => files.work({ ...all, cover: ref + 'full.jpg' }));
  await rejectsAsync(400, () => files.work({ cover: jpeg(640) }));
  assert(objects.size === 0);
  fail = true;
  await rejectsAsync(502, () => files.work(all));
  assert(objects.size === 0);
  fail = false;
  const uploaded = await files.work(all);
  assert(objects.size === 4 && coverSource({ ...published, content: uploaded })?.small?.endsWith('/cover-small.jpg'));
  await files.removeWork(uploaded);
  const legacy = { ...published.content, ...await files.work(pair) };
  assert(objects.size === 2 && legacy.cover === '' && legacy.coverSmall === '');
  assert(coverSource({ ...published, content: legacy })?.large?.endsWith('/thumb.jpg'));
});
