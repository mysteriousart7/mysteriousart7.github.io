'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { openStore, publicData } = require('../lib/store.cjs');
const { createAuth, initializeAdmin } = require('../lib/auth.cjs');

const session = () => ({
  headers: {},
  setHeader(key, value) { if (key === 'Set-Cookie') this.headers.cookie = value.split(';')[0]; }
});

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tattoo-profiles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function seed() {
  const artists = Object.entries({ zhimo: '之墨', uu: 'UU', muheng: '目恒', yuqi: '与栖' })
    .map(([id, name]) => ({ id, name, role: id === 'yuqi' ? 'admin' : 'artist', username: '', active: true }));
  artists[0].avatar = '/images/zhimo/portrait.jpg';
  return { artists, works: [
    { id: 'seed-12345678', image: '/images/zhimo/photos/leaf.jpeg' },
    { id: 'seed-87654321', image: '/images/zhimo/designs/mountain.jpeg' }
  ] };
}

test('旧工作台更新素材路径，保留编辑、停用和自行上传的内容', t => {
  const dir = directory(t);
  const previous = {
    version: 1, passwords: { zhimo: { hash: 'existing' } },
    artists: [
      { ...seed().artists[0], role: 'admin', avatar: '/images/768.jpg', name: '原艺名', bio: '保留简介' },
      { id: 'existing-uu', name: 'uu', active: false, avatar: '/media/custom/avatar.jpg' }
    ],
    works: [
      { id: 'seed-12345678', image: '/images/12345678-first.jpeg', title: '新标题', status: 'draft' },
      { id: 'seed-87654321', image: '/media/custom/full.jpg', status: 'published' }
    ]
  };
  writeFileSync(join(dir, 'studio.json'), JSON.stringify(previous));
  const store = openStore(dir, seed);
  assert.equal(store.data.version, 4);
  assert.deepEqual(store.data.artists.map(a => a.id), ['zhimo', 'existing-uu', 'muheng', 'yuqi']);
  assert.deepEqual(store.data.artists[0], { ...previous.artists[0], username:'zhimo', avatar: seed().artists[0].avatar });
  assert.deepEqual(store.data.artists[1], { ...previous.artists[1], username:'' });
  assert.deepEqual(store.data.works[0], { ...previous.works[0], image: seed().works[0].image });
  assert.deepEqual(store.data.works[1], previous.works[1]);
  store.update(data => { data.artists[2].active = false; });
  assert.deepEqual(openStore(dir, seed).data, store.data);
});

test('已保存的工作台同步静态预览和空头像，保留个人编辑、替换上传与其他作品', t => {
  const dir = directory(t);
  const file = join(dir, 'studio.json');
  const template = seed();
  const portrait = '/images/yuqi/portrait.webp';
  template.artists.find(a => a.id === 'yuqi').avatar = portrait;
  for (const work of template.works) {
    work.thumb = '/assets/previews/' + work.id + '.webp';
    work.srcset = '';
  }
  const saved = { ...seed(), version: 4, passwords: {} };
  const artist = saved.artists.find(a => a.id === 'yuqi');
  Object.assign(artist, { avatar: '', bio: '保留简介', name: '保留艺名' });
  Object.assign(saved.works[0], { thumb: '/assets/previews/old.webp', srcset: '/assets/previews/old.webp 320w',
    status: 'draft', title: '新标题', date: '2021-10-12' });
  Object.assign(saved.works[1], { image: '/media/custom/full.jpg', thumb: '/media/custom/320.webp',
    srcset: '/media/custom/320.webp 320w', cover: '/media/custom/cover.webp' });
  saved.works.push({ ...saved.works[0], id: 'other' });
  writeFileSync(file, JSON.stringify(saved));
  const store = openStore(dir, () => template);
  assert.deepEqual(store.data.works[0], { ...saved.works[0], thumb: template.works[0].thumb, srcset: '' });
  assert.deepEqual(store.data.works.slice(1), saved.works.slice(1));
  assert.deepEqual(store.data.artists.find(a => a.id === 'yuqi'), { ...artist, avatar: portrait });
  assert.deepEqual(JSON.parse(readFileSync(file)), saved);

  // A later reload must update fresh preview references but keep any custom portrait.
  artist.avatar = '/media/custom/full.webp';
  template.works[0].thumb = '/assets/previews/refreshed.webp';
  writeFileSync(file, JSON.stringify(saved));
  assert.equal(store.data.works[0].thumb, template.works[0].thumb);
  assert.deepEqual(store.data.artists.find(a => a.id === 'yuqi'), artist);
});

test('只有管理员能为预置档案开通一次登录，原有资料随账号保留', async t => {
  const dir = directory(t);
  const store = openStore(dir, seed);
  const auth = createAuth(store);
  const admin = session(), member = session();
  const credentials = { username: 'uu', password: 'Local-test-1234' };
  const bind = { artistId: 'uu', ...credentials };
  assert.deepEqual(store.data.passwords, {});
  assert.equal(auth.setup, undefined);
  await assert.rejects(auth.login(member, member, credentials), { status: 401 });
  await initializeAdmin(store, 'Test-admin-1234');
  await assert.rejects(auth.login(admin, admin, { username: 'yuqi', password: 'Test-admin-1234' }), { status: 401 });
  await auth.login(admin, admin, { username: ' AdMiN ', password: 'Test-admin-1234' });
  assert.equal(auth.current(admin).username, 'admin');
  assert.equal(auth.current(admin).role, 'admin');
  assert.equal(auth.current(admin).id, 'yuqi');
  await assert.rejects(initializeAdmin(store, 'another-password'), { status: 409 });
  auth.editArtist(admin, 'uu', { bio: '已编辑的简介' });
  await assert.rejects(auth.addArtist(member, bind), { status: 401 });
  await assert.rejects(auth.addArtist(admin, { name: 'uu', ...credentials }), { status: 409 });
  await auth.addArtist(admin, bind);
  assert.equal(store.data.artists.length, 4);
  const { user } = await auth.login(member, member, credentials);
  assert.equal(user.id, 'uu');
  assert.equal(user.bio, '已编辑的简介');
  assert.equal(user.role, 'artist');
  for (const artist of publicData(store.data).artists) {
    for (const key of ['username','email','role']) assert.ok(!(key in artist));
  }
  const other = { ...bind, username: 'another' };
  await assert.rejects(auth.addArtist(admin, other), { status: 409 });
  await assert.rejects(auth.addArtist(member, { ...other, artistId: 'yuqi' }), { status: 403 });
  assert.throws(() => auth.editArtist(member, 'uu', { role:'admin' }), { status:403 });
  assert.throws(() => auth.editArtist(member, 'uu', { username:'yuqi' }), { status:403 });
  for (const username of ['New@invalid','a..b','user.']) {
    await assert.rejects(auth.addArtist(admin, { ...other, username }), { status: 400 });
  }
  await assert.rejects(auth.addArtist(admin, { ...other, artistId: 'muheng', username:'zhimo' }), { status: 409 });
  auth.editArtist(admin, 'muheng', { active: false });
  await assert.rejects(auth.addArtist(admin, { ...other, artistId: 'muheng' }), { status: 409 });
  const { artist } = await auth.addArtist(admin, { name:'新纹身师', username:'New.1', password:credentials.password });
  assert.equal(artist.username, 'new.1');
  assert.equal(artist.role, 'artist');
  const restarted = createAuth(openStore(dir, seed));
  assert.equal((await restarted.login(member, member, credentials)).user.id, 'uu');
});

test('店主只能为已有登录的纹身师授权，撤销后原会话立即失去跨账号权限', async t => {
  const store = openStore(directory(t), seed);
  const auth = createAuth(store);
  const owner = session(), member = session();
  const password = 'Test-only-roles-456';
  await initializeAdmin(store, password);
  await auth.login(owner, owner, {username:'admin', password});
  const grant = {role:'admin'}, revoke = {role:'artist'};
  assert.throws(() => auth.setRole(owner, 'uu', grant), {status:409});
  assert.throws(() => auth.setRole(owner, 'yuqi', revoke), {status:403});
  assert.throws(() => auth.setRole(owner, 'uu', {role:'owner'}), {status:400});
  await auth.addArtist(owner, {artistId:'uu', username:'uu', password});
  await auth.login(member, member, {username:'uu', password});
  assert.throws(() => auth.setRole(member, 'uu', grant), {status:403});
  auth.setRole(owner, 'uu', grant);
  assert.equal(auth.current(member).role, 'admin');
  auth.editArtist(member, 'zhimo', {bio:'管理员可修改'});
  assert.throws(() => auth.setRole(member, 'zhimo', grant), {status:403});
  assert.throws(() => auth.editArtist(member, 'yuqi', {active:false}), {status:403});
  assert.throws(() => auth.editArtist(owner, 'uu', {active:false}), {status:403});
  auth.setRole(owner, 'uu', revoke);
  assert.equal(auth.current(member).role, 'artist');
  assert.throws(() => auth.editArtist(member, 'zhimo', {bio:'拒绝'}), {status:403});
  auth.editArtist(owner, 'uu', {active:false});
  assert.throws(() => auth.setRole(owner, 'uu', grant), {status:409});
});

test('迁移时保留之墨原密码和权限，直到与栖的密码设置成功', async t => {
  const dir = directory(t);
  const scratch = openStore(directory(t), seed);
  const oldPassword = 'Old-password-123';
  const newPassword = 'New-password-456';
  await initializeAdmin(scratch, oldPassword);
  const saved = {
    version: 2, passwords: { zhimo: scratch.data.passwords.yuqi },
    artists: [{ id:'zhimo', name:'之墨', role:'admin', active:true, email:'old@example.test' }],
    works: [{ id:'local', image:'/media/keep/full.jpg', theme:'old', placement:'手臂' }]
  };
  const file = join(dir, 'studio.json');
  writeFileSync(file, JSON.stringify(saved));
  const web = openStore(dir, seed);
  const cli = openStore(dir, seed);
  const auth = createAuth(web);
  const old = session(), owner = session();
  const zhimo = { username:'zhimo', password:oldPassword };
  const yuqi = { username:'admin', password:newPassword };
  await auth.login(old, old, zhimo);
  assert.equal(auth.current(old).role, 'admin');
  assert.equal(auth.current(old).email, undefined);
  await assert.rejects(auth.login(owner, owner, { ...yuqi, password:oldPassword }), { status:401 });
  await assert.rejects(auth.addArtist(old, { artistId:'uu', ...yuqi }), { status:409 });
  await assert.rejects(auth.addArtist(old, { artistId:'yuqi', username:'yuqi', password:newPassword }), { status:409 });
  await assert.rejects(initializeAdmin(cli, 'short'), { status:400 });
  assert.deepEqual(JSON.parse(readFileSync(file)), saved);
  auth.editArtist(old, 'zhimo', { bio:'两个进程之间的改动' });
  await initializeAdmin(cli, newPassword);
  assert.equal(auth.current(old).bio, '两个进程之间的改动');
  assert.equal(auth.current(old).role, 'artist');
  await assert.rejects(auth.addArtist(old, { name:'普通账号', username:'other', password:oldPassword }), { status:403 });
  await auth.login(owner, owner, yuqi);
  assert.equal(auth.current(owner).role, 'admin');
  await auth.login(old, old, zhimo);
  assert.equal(auth.current(old).id, 'zhimo');
  await assert.rejects(auth.login(owner, owner, { ...yuqi, password:oldPassword }), { status:401 });
  assert.deepEqual(web.data.passwords.zhimo, saved.passwords.zhimo);
  assert.deepEqual(web.data.works, [{ id:'local', image:'/media/keep/full.jpg', placement:'手臂' }]);
  assert.deepEqual(web.data.artists.filter(a => a.role === 'admin').map(a => a.id), ['yuqi']);
  auth.editArtist(old, 'zhimo', { city:'西安' });
  assert.equal(cli.data.artists[0].city, '西安');
  assert.equal(cli.data.artists[0].role, 'artist');
});

test('同时首次初始化只能有一个成功，写入失败时保留存档', async t => {
  const dir = directory(t);
  const store = openStore(dir, seed);
  const result = await Promise.allSettled([
    initializeAdmin(openStore(dir, seed), 'first-password'),
    initializeAdmin(openStore(dir, seed), 'second-password')
  ]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(result.find(r => r.status === 'rejected').reason.status, 409);
  const before = structuredClone(store.data);
  assert.ok(before.passwords.yuqi);
  writeFileSync(join(dir, 'studio.json.lock'), '');
  assert.throws(() => store.update(data => { data.artists = []; }), { status:409 });
  assert.deepEqual(openStore(dir, seed).data, before);
});

test('已有与栖账号须凭原密码升级，不能用初始化命令改密', async t => {
  const dir = directory(t);
  const store = openStore(dir, seed);
  const originalPassword = 'Saved-password-789';
  await initializeAdmin(store, originalPassword);
  const record = structuredClone(store.data.passwords.yuqi);
  store.update(data => {
    data.artists.find(a => a.id === 'yuqi').role = 'artist';
    data.artists.find(a => a.id === 'zhimo').role = 'admin';
  });
  await assert.rejects(initializeAdmin(store, 'New-password-000'), { status:403 });
  assert.equal(store.data.artists.find(a => a.id === 'zhimo').role, 'admin');
  await initializeAdmin(store, originalPassword);
  assert.deepEqual(store.data.passwords.yuqi, record);
  assert.equal(store.data.artists.find(a => a.id === 'yuqi').role, 'admin');
});

test('本机目录仅首次补旧空白档案和原始作品日期，保留编辑过的简介、图片与日期', t => {
  const dir = directory(t);
  const current = seed();
  current.artists.forEach(a => { a.bio = a.name + '的介绍'; });
  current.works.forEach(w=> { w.date = '2026-12-16'; });
  const old = structuredClone(current);
  old.artists[1].bio = '自编简介';
  old.artists[2].bio = '';
  old.works[0].date = '2024-01-01';
  old.works[1].date = '';
  writeFileSync(join(dir,'studio.json'), JSON.stringify({...old, version:3, passwords:{}}));
  const store = openStore(dir, () => current);
  assert.equal(store.data.artists[1].bio,'自编简介');
  assert.equal(store.data.artists[2].bio,'目恒的介绍');
  assert.equal(store.data.works[0].date,'2024-01-01');
  assert.equal(store.data.works[1].date,'2026-12-16');
  store.update(data=>{ data.artists[2].bio = ''; data.works[1].date = ''; });
  const reopened = openStore(dir, () => current);
  assert.equal(reopened.data.artists[2].bio,'');
  assert.equal(reopened.data.works[1].date,'');
});
