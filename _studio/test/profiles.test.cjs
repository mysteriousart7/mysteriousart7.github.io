'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { openStore, publicData } = require('../lib/store.cjs');
const { createAuth } = require('../lib/auth.cjs');

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tattoo-profiles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function seed() {
  const artists = Object.entries({ zhimo: '之墨', uu: 'UU', muheng: '目恒', yuqi: '与栖' })
    .map(([id, name]) => ({ id, name, role: id === 'zhimo' ? 'admin' : 'artist', email: '', active: true }));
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
      { ...seed().artists[0], avatar: '/images/768.jpg', name: '原艺名', bio: '保留简介' },
      { id: 'existing-uu', name: 'uu', active: false, avatar: '/media/custom/avatar.jpg' }
    ],
    works: [
      { id: 'seed-12345678', image: '/images/12345678-first.jpeg', title: '新标题', status: 'draft' },
      { id: 'seed-87654321', image: '/media/custom/full.jpg', status: 'published' }
    ]
  };
  writeFileSync(join(dir, 'studio.json'), JSON.stringify(previous));
  const store = openStore(dir, seed);
  assert.equal(store.needsSetup, false);
  assert.deepEqual(store.data.artists.map(a => a.id), ['zhimo', 'existing-uu', 'muheng', 'yuqi']);
  assert.deepEqual(store.data.artists[0], { ...previous.artists[0], avatar: seed().artists[0].avatar });
  assert.deepEqual(store.data.artists[1], previous.artists[1]);
  assert.deepEqual(store.data.works[0], { ...previous.works[0], image: seed().works[0].image });
  assert.deepEqual(store.data.works[1], previous.works[1]);
  store.update(data => { data.artists[2].active = false; });
  assert.deepEqual(openStore(dir, seed).data, store.data);
});

test('只有管理员能为预置档案开通一次登录，原有资料随账号保留', async t => {
  const dir = directory(t);
  const store = openStore(dir, seed);
  const auth = createAuth(store);
  const session = () => ({
    headers: {},
    setHeader(key, value) { if (key === 'Set-Cookie') this.headers.cookie = value.split(';')[0]; }
  });
  const admin = session(), member = session();
  const credentials = { email: 'uu@example.test', password: 'Local-test-1234' };
  const bind = { artistId: 'uu', ...credentials };
  assert.deepEqual(store.data.passwords, {});
  await auth.setup(admin, admin, { email: 'owner@example.test', password: 'Test-admin-1234' });
  auth.editArtist(admin, 'uu', { bio: '已编辑的简介' });
  await assert.rejects(auth.addArtist(member, bind), { status: 401 });
  await assert.rejects(auth.addArtist(admin, { name: 'uu', ...credentials }), { status: 409 });
  await auth.addArtist(admin, bind);
  assert.equal(store.data.artists.length, 4);
  const { user } = await auth.login(member, member, credentials);
  assert.equal(user.id, 'uu');
  assert.equal(user.bio, '已编辑的简介');
  assert.equal(user.role, 'artist');
  assert.ok(!JSON.stringify(publicData(store.data)).includes(credentials.email));
  const other = { ...bind, email: 'another@example.test' };
  await assert.rejects(auth.addArtist(admin, other), { status: 409 });
  await assert.rejects(auth.addArtist(member, { ...other, artistId: 'yuqi' }), { status: 403 });
  auth.editArtist(admin, 'yuqi', { active: false });
  await assert.rejects(auth.addArtist(admin, { ...other, artistId: 'yuqi' }), { status: 409 });
  const restarted = createAuth(openStore(dir, seed));
  assert.equal((await restarted.login(member, member, credentials)).user.id, 'uu');
});
