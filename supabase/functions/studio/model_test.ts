import {
  type Account, type Artist, type Work, InputError, admin, editProfile, editWork,
  passwordOf, profileView, usernameOf, workView,
} from './model.ts';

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
