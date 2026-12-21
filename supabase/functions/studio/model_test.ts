import {
  type Account, type Artist, type Work, InputError, admin, editProfile, editWork,
  passwordOf, profileView, usernameOf, validateRole, workView,
} from './model.ts';
import { type CoverRow, coverSource, coverView, galleryView, media } from './media.ts';
import { mediaPlan, validateVideo } from './media-plan.ts';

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

Deno.test('只有与栖可授予和撤销管理员，不能撤销或停用店主', () => {
  assert(admin(owner));
  assert(!admin({ ...owner, username: 'yuqi' }));
  assert(!admin({ ...owner, artist_id: 'zhimo' }));
  assert(!admin({ ...owner, role: 'artist' }));
  const manager = { ...artist, role: 'admin' };
  assert(admin(manager));
  assert(validateRole(owner, row, { role: 'admin' }) === 'admin');
  assert(validateRole(owner, row, { role: 'artist' }) === 'artist');
  rejects(400, () => validateRole(owner, row, { role: 'owner' }));
  rejects(403, () => validateRole(artist, row, { role: 'admin' }));
  rejects(403, () => validateRole(manager, row, { role: 'artist' }));
  rejects(403, () => validateRole(owner, { ...row, id: 'yuqi' }, { role: 'artist' }));
  rejects(409, () => validateRole(owner, { ...row, active: false }, { role: 'admin' }));
  rejects(403, () => editProfile({ ...row, id: 'yuqi' }, { active: false }, manager));
  assert(editWork(null, { artistId: 'uu' }, manager).artist_id === 'uu');
  assert(profileView(row, manager).role === 'admin');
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
  assert(!('mediaVersion' in workView(photo, false)));
  assert(workView(photo, true).mediaVersion === '1');
  assert(editWork(photo, { image: 'storage:other' }, artist).content.image === photo.content.image);
  rejects(403, () => editProfile(row, { avatar: 'storage:other' }, artist));
});

Deno.test('发布实拍无需旧勾选项且不篡改历史记录，新作品默认今天，回收站作品先恢复草稿', () => {
  const publish = { status: 'published' };
  const fresh = editWork(null, { consent: true, featured: true }, artist).content;
  assert(fresh.date === String(fresh.createdAt).slice(0, 10));
  assert(!('consent' in fresh || 'featured' in fresh));
  assert(editWork(photo, { ...publish, consent: 'true' }, artist).content.consent === false);
  assert(editWork(null, { date: '2024-02-29' }, artist).content.date === '2024-02-29');
  rejects(400, () => editWork(photo, { ...publish, title: '   ' }, artist));
  rejects(400, () => editWork(photo, { ...publish, date: '2025-02-29' }, artist));
  rejects(400, () => editWork({ ...photo, status: 'trash' }, publish, artist));
  assert(editWork(photo, publish, artist).status === 'published');
  assert(editWork(photo, { status: 'published', kind: 'design' }, artist).status === 'published');
});

Deno.test('实拍和设计稿只填作品名称即可发布，可清空旧简介与部位，草稿可无标题', () => {
  for (const kind of ['photo', 'design']) {
    const input = { kind, status: 'published', title: '风过竹林' };
    const created = editWork(null, input, artist);
    assert(created.content.description === '' && created.content.placement === '');
    const updated = editWork(photo, { ...input, description: ' ', placement: '' }, artist);
    assert(updated.content.description === '' && updated.content.placement === '');
    assert(editWork(photo, { ...input, date: '' }, artist).content.placement === '手臂');
    rejects(400, () => editWork(null, { ...input, title: '' }, artist));
    assert(editWork(null, { kind, status: 'draft' }, artist).content.title === '');
  }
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

const poster = new Blob([new Uint8Array([255, 216, 255, 192, 0, 8, 8, 0, 48, 0, 36, 1])], { type: 'image/jpeg' });
const clip = new Blob([new Uint8Array([0, 0, 0, 24]), 'ftypisom', new Uint8Array(12)], { type: 'video/mp4' });
const mixed = {
  mediaOrder: '["new:1","new:0"]',
  file0: poster, thumb0: poster, width0: '36', height0: '48',
  file1: clip, thumb1: poster,
};

Deno.test('作品媒体只引用本版本内的项目，拒绝无效顺序、伪造格式和不完整上传', async () => {
  assert(mediaPlan({ title: '新标题' }, photo) === null);
  const old = { mediaOrder: '["old:0"]', mediaVersion: '1' };
  const entry = mediaPlan(old, photo)?.[0];
  assert(entry && 'keep' in entry && entry.keep.image === photo.content.image);
  rejects(409, () => mediaPlan({ ...old, mediaVersion: '2' }, photo));
  rejects(409, () => mediaPlan({ mediaOrder: old.mediaOrder }, photo));
  rejects(400, () => mediaPlan(old, null));
  for (const mediaOrder of ['[]', 'not json', '{}', '["old:1"]', '["old:0","old:0"]',
    '["old:-1"]', '["new:1"]', '["new:0"]', '["https://example.test/"]', '["old:0","new:0"]']) {
    rejects(400, () => mediaPlan({ ...old, mediaOrder }, photo));
  }
  rejects(400, () => mediaPlan({ ...mixed, mediaOrder: '["new:1"]' }, null));
  rejects(400, () => mediaPlan({ ...mixed, file: clip }, null));
  rejects(400, () => mediaPlan({ ...mixed, file2: clip }, null));
  rejects(400, () => mediaPlan({ ...mixed, thumb1: '' }, null));
  rejects(400, () => mediaPlan({ ...mixed, mediaOrder: JSON.stringify(Array.from({ length: 10 }, (_, n) => 'new:' + n)) }, null));
  await validateVideo(clip);
  const ebml = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84]);
  await validateVideo(new Blob([ebml, 'webm'], { type: 'video/webm' }));
  await rejectsAsync(400, () => validateVideo(new Blob([ebml, 'matroska'], { type: 'video/webm' })));
  await rejectsAsync(400, () => validateVideo(new Blob([clip], { type: 'video/webm' })));
  await rejectsAsync(400, () => validateVideo(new Blob(['0000ftypheic'], { type: 'video/mp4' })));
  await rejectsAsync(413, () => validateVideo(new Blob([], { type: 'video/mp4' })));
});

Deno.test('图文视频一起保存、签名和公开，失败时仅回滚新增文件，换封面保留其他媒体', async () => {
  const objects = new Set<string>();
  let fail = true;
  const files = media({ storage: { from: () => ({
    upload(path: string) {
      if (fail && objects.size === 3) return { error: true };
      objects.add(path);
      return { error: null };
    },
    remove(paths: string[]) {
      for (const path of paths) objects.delete(path);
      return { error: null };
    },
    createSignedUrls(paths: string[]) {
      return { data: paths.map(path => ({ path, signedUrl: baseUrl + '/' + path + '?token=test' })), error: null };
    },
  }) } } as unknown as Parameters<typeof media>[0]);
  await rejectsAsync(502, () => files.prepareWork(mixed, null));
  assert(objects.size === 0);
  fail = false;
  const upload = (await files.prepareWork(mixed, null))!;
  const items = upload.patch.media;
  assert(items.length === 2 && items[0].type === 'video' && items[1].type === 'image' && objects.size === 4);
  const saved = { ...photo, status: 'published', content: { ...photo.content, ...upload.patch } };
  const visible = workView(saved, false);
  assert(visible.image === items[0].image && visible.thumb === items[0].thumb && visible.type === 'video');
  const cover = coverSource({ ...saved, artist: row });
  assert(cover?.large?.endsWith('/thumb.jpg') && cover?.small === cover?.large);
  const publishedView = galleryView([], [visible], baseUrl);
  const gallery = publishedView.works[0].media as Record<string, unknown>[];
  assert(gallery.length === 2 && gallery[0].type === 'video' && gallery[1].type === 'image');
  assert(gallery[0].image !== gallery[1].image && gallery[0].image === publishedView.works[0].image);
  assert(!/storage:|token=|mediaVersion|consent/.test(JSON.stringify(publishedView)));
  const signed = workView(saved, true);
  await files.sign([signed]);
  assert(!JSON.stringify(signed).includes('storage:') && JSON.stringify(signed).includes('?token=test'));
  assert(String(items[0].image).startsWith('storage:'));
  assert(mediaPlan({ file: poster }, saved)?.length === 2);
  const reorder = (await files.prepareWork({ mediaVersion: '1', mediaOrder: '["old:1","old:0"]' }, saved))!;
  assert(reorder.patch.media[0].image === items[1].image);
  await reorder.cleanup();
  assert(objects.size === 4);
  const rollback = (await files.prepareWork({ ...mixed, mediaVersion: '1', mediaOrder: '["new:0","old:1","new:1"]' }, saved))!;
  assert(objects.size === 8);
  await rollback.rollback();
  assert(objects.size === 4);
  const remove = (await files.prepareWork({ mediaVersion: '1', mediaOrder: '["old:1"]' }, saved))!;
  assert(objects.size === 4);
  await remove.cleanup();
  assert(objects.size === 2 && objects.has(String(items[1].image).slice(8)) && objects.has(String(items[1].thumb).slice(8)));
});

Deno.test('视频按作品和版本校验，支持分段播放，撤下或移除的媒体不能访问', async () => {
  const version = '889900ff-5555-4666-8777-888888888888';
  const video = { type: 'video', image: 'storage:' + version + '/full.mp4', thumb: 'storage:' + version + '/thumb.jpg' };
  const work = { ...published, content: { ...published.content, media: [published.content, video] } };
  const files = media({ storage: { from: () => ({
    createSignedUrl(path: string) {
      assert(path === version + '/full.mp4' || path === folder + '/full.jpg');
      return { data: { signedUrl: baseUrl + '/video?token=private' }, error: null };
    },
  }) } } as unknown as Parameters<typeof media>[0], async (_url, init) => {
    if (init.method === 'HEAD') return new Response(null, { headers: { 'content-length': '230' } });
    const range = new Headers(init.headers).get('range');
    if (range === 'bytes=230-') return new Response('error', { status: 416, headers: { 'content-range': 'bytes */230' } });
    assert(range === 'bytes=4-6');
    return new Response('vid', { status: 206, headers: {
      'content-range': 'bytes 4-6/230', 'content-length': '3', 'x-ignored': 'private',
    } });
  });
  const headers = new Headers();
  const response = await files.streamWork(work, 'full', version, headers, 'bytes=4-6');
  assert(response.status === 206 && await response.text() === 'vid');
  assert(response.headers.get('content-type') === 'video/mp4' && !response.headers.get('x-ignored'));
  assert(response.headers.get('content-range') === 'bytes 4-6/230' && response.headers.get('accept-ranges') === 'bytes');
  assert(response.headers.get('content-length') === '3' && response.headers.get('cache-control') === 'no-store');
  const still = await files.streamWork(published, 'full', folder, headers, 'bytes=4-6');
  assert(still.status === 206 && still.headers.get('content-type') === 'image/jpeg' && await still.text() === 'vid');
  const head = await files.streamWork(work, 'full', version, headers, null, true);
  assert(head.status === 200 && head.body === null && head.headers.get('content-length') === '230');
  const invalid = await files.streamWork(work, 'full', version, headers, 'bytes=230-');
  assert(invalid.status === 416 && invalid.headers.get('content-range') === 'bytes */230');
  await rejectsAsync(416, () => files.streamWork(work, 'full', version, headers, 'bytes=1-2,4-6'));
  for (const bad of [published, { ...work, status: 'draft' }, { ...work, artist: { ...row, active: false } }]) {
    await rejectsAsync(404, () => files.streamWork(bad, 'full', version, headers));
  }
});
