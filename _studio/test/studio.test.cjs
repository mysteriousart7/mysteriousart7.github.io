'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const sharp = require('sharp');

const root = resolve(__dirname, '../..');
const owner = { username: 'admin', password: 'Local-test-1234' };
const member = { name: '山岚', username: 'shanlan', password: 'Studio-test-1234' };

// Every scenario gets its own loopback server and a disposable data directory.
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tattoo-studio-test-'));
  const { openStore } = require('../lib/store.cjs');
  const { initializeAdmin } = require('../lib/auth.cjs');
  const { seed } = require('../public.cjs');
  await initializeAdmin(openStore(dir, seed), owner.password);
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  const origin = 'http://127.0.0.1:' + port;
  await new Promise(resolve => socket.close(resolve));

  let child;
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function start() {
    await stop();
    child = spawn(process.execPath, ['_studio/server.cjs'], {
      cwd: root, env: { ...process.env, PORT: String(port), STUDIO_DATA_DIR: dir },
      stdio: ['ignore', 'ignore', 'inherit']
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw Error('Studio failed to start');
      const res = await fetch(origin + '/api/session').catch(() => null);
      if (res?.ok) { await res.text(); return; }
      await delay(50);
    }
    throw Error('Studio did not become ready');
  }

  function client() {
    let cookie;
    return async (path, method = 'GET', body, expected = 'ok', from = origin) => {
      const headers = { origin: from };
      if (cookie) headers.cookie = cookie;
      if (body && !(body instanceof FormData) && !(body instanceof Blob)) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(body);
      }
      const res = await fetch(origin + path, { method, headers, body, redirect: 'manual' });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const type = res.headers.get('content-type') || '';
      const result = type.includes('application/json') ? await res.json()
        : type.startsWith('image/') ? Buffer.from(await res.arrayBuffer()) : await res.text();
      const valid = expected === 'ok' ? res.ok : expected.includes(res.status);
      assert.ok(valid, method + ' ' + path + ' → ' + res.status + ' ' + (result?.error || ''));
      return result;
    };
  }
  await start();
  return { client, restart: start, dir };
}

async function photo(path, type) {
  const form = new FormData();
  form.set('kind', 'photo');
  form.set('status', 'draft');
  form.set('file', new Blob([await readFile(join(root, path))], { type }), path.split('/').pop());
  return form;
}

test('访客可从工作室介绍查看预约须知和设计稿', async t => {
  const { client } = await fixture(t);
  const visit = client();
  const home = await visit('/');
  assert.match(home, /href="#about"/);
  assert.match(home, /id="about"[\s\S]*关于我们[\s\S]*西安[\s\S]*洛杉矶[\s\S]*小红书[\s\S]*玄古道印/);
  assert.match(home, /href="\.\/faq\.html">预约前/);
  const faq = await visit('/faq.html');
  assert.match(faq, /src="\.\/assets\/brand\/front\.jpg"/);
  assert.match(faq, /告诉我们/);
  assert.match(faq, /和我们沟通构图后/);
  assert.doesNotMatch(faq, /告诉之墨|和之墨沟通/);
  assert.match(faq, /之墨[\s\S]*人民币 2000 元\/小时/);
  assert.match(home, /href="mailto:mysteriousart7@gmail\.com"/);
  assert.match(home, /id="studio-wechat"[^>]*>xuangudaoyin</);
  const qr = await visit('/assets/brand/wechat.jpg');
  assert.equal(qr.readUInt16BE(0), 0xffd8);
  const brand = await visit('/assets/brand/front.jpg');
  assert.equal(brand.readUInt16BE(0), 0xffd8);
  assert.deepEqual(await visit('/images/front.jpg'), brand);
  await visit('/assets/brand/logo.jpg', 'GET', null, [404]);
  assert.match(await visit('/robots.txt'), /sitemap\.xml/);
  assert.match(await visit('/sitemap.xml'), /faq\.html/);
  assert.match(await visit('/designs.html'), /<h1 id="designs-title">设计稿<\/h1>/);
  assert.match(await visit('/portfolio.html'), /<h2 id="designs-title">设计稿<\/h2>/);
});

test('四位纹身师均可访问，作品的公开署名、作者链接和归档路径一致', async t => {
  const { client } = await fixture(t);
  const visit = client();
  for (const [id, name] of Object.entries({ zhimo: '之墨', uu: 'UU', muheng: '目恒', yuqi: '与栖' })) {
    const profile = await visit('/artist.html?artist=' + id);
    assert.ok(profile.includes('<h2>' + name + '</h2>'));
    assert.equal(profile.match(/class="artist-card"/g).length, 1);
    assert.ok(!profile.includes('个人简介待补充'));
  }
  for (const [path, count] of [['photos', 1], ['designs', 13], ['portfolio', 14]]) {
    const html = await visit('/' + path + '.html?artist=zhimo');
    const links = [...html.matchAll(/<a class="piece" href="(\/images\/zhimo\/(?:photos|designs)\/[^"]+)"/g)];
    assert.equal(links.length, count);
    assert.equal(html.match(/<span class="work-artist">之墨<\/span>/g).length, count);
    assert.equal(html.match(/<time datetime="/g).length, count);
    assert.equal(html.match(/"@id":"https:\/\/ma-tattoo\.com\/artist\.html#artist-zhimo"/g).length, count);
    if (path === 'portfolio') for (const [, image] of links) assert.ok(Buffer.isBuffer(await visit(image)));
  }
  await visit('/images/zhimo/photos/draft.jpeg', 'GET', null, [404]);
  const empty = await visit('/portfolio.html?artist=uu');
  assert.ok(empty.includes('暂无公开作品') && !empty.includes('银杏知秋'));
});

test('禁用公开注册，登录、修改密码和个人资料在重启后仍有效', async t => {
  const { client, restart } = await fixture(t);
  const admin = client(), visitor = client();
  assert.equal((await admin('/api/session')).user, null);
  assert.ok((await visitor('/portfolio.html')).includes('墨鹿流金'));
  await visitor('/api/studio', 'GET', null, [401, 403]);
  await visitor('/api/setup', 'POST', owner, [403], 'https://other.example');
  const { user } = await admin('/api/login', 'POST', owner);
  assert.equal(user.role, 'admin');
  assert.equal(user.name, '与栖');
  assert.equal((await admin('/api/studio')).works.length, 14);
  await visitor('/api/setup', 'POST', member, [401, 403, 404]);
  await visitor('/.studio-data/studio.json', 'GET', null, [403, 404]);
  await visitor('/_studio/server.cjs', 'GET', null, [403, 404]);
  await admin('/api/artists/' + user.id, 'PATCH', { bio: '山水之间测试简介' });
  const password = 'Changed-test-4321';
  await admin('/api/password', 'POST', { currentPassword: owner.password, password });
  await restart();
  assert.equal((await visitor('/api/session')).user, null);
  await visitor('/api/login', 'POST', owner, [401, 403]);
  await visitor('/api/login', 'POST', { ...owner, password });
  assert.equal((await visitor('/api/studio')).user.bio, '山水之间测试简介');
  const page = await visitor('/artist.html?artist=' + user.id);
  assert.match(page, /山水之间测试简介/);
  assert.ok(!page.includes(owner.password));
  await visitor('/api/logout', 'POST', {});
  await visitor('/api/studio', 'GET', null, [401, 403]);
});

test('草稿与原图隔离、发布校验、访客预览、下架、回收、账号停用', async t => {
  const { client, dir } = await fixture(t);
  const admin = client(), artist = client(), peer = client(), guest = client();
  const { user } = await admin('/api/login', 'POST', owner);
  const { artist: profile } = await admin('/api/artists', 'POST', member);
  const other = { ...member, name: '半夏', username: 'banxia' };
  await admin('/api/artists', 'POST', other);
  await peer('/api/login', 'POST', { username: other.username, password: other.password });
  await artist('/api/login', 'POST', { username: member.username, password: member.password });
  const own = await artist('/api/studio');
  assert.deepEqual(own.works, []);
  assert.deepEqual(own.artists.map(a => a.id), [profile.id]);
  const seeded = (await admin('/api/studio')).works[0];
  await artist('/api/works/' + seeded.id, 'PATCH', { status: 'trash' }, [403, 404]);
  await artist('/api/artists/' + user.id, 'PATCH', { name: '山岚' }, [403, 404]);
  await artist('/api/artists/' + profile.id, 'PATCH', { role: 'admin' }, [403]);
  await artist('/api/artists', 'POST', { ...member, username: 'other' }, [403, 404]);

  const { work } = await artist('/api/works', 'POST', await photo('images/zhimo/designs/hua-jian.jpeg', 'image/jpeg'));
  const path = '/api/works/' + work.id;
  assert.equal(work.artistId, profile.id);
  assert.equal(work.status, 'draft');
  assert.equal(work.srcset, '');
  assert.equal(work.cover, work.thumb);
  assert.equal(work.coverSmall, work.thumb);
  assert.deepEqual((await readdir(join(dir, dirname(work.image)))).sort(), ['full.jpg', 'thumb.webp']);
  const original = await sharp(await artist(work.image)).metadata();
  const thumb = await sharp(await artist(work.thumb)).metadata();
  assert.deepEqual([original.width, original.height], [work.width, work.height]);
  assert.equal(thumb.format, 'webp');
  assert.equal(thumb.width, Math.round(1800 * work.width / work.height));
  assert.equal(thumb.height, 1800);
  assert.deepEqual((await peer('/api/studio')).works, []);
  await peer(path, 'PATCH', { title: '不属于我的作品' }, [403, 404]);
  for (const url of [work.image, work.thumb]) {
    await guest(url, 'GET', null, [401, 403, 404]);
    await peer(url, 'GET', null, [403, 404]);
    assert.ok(Buffer.isBuffer(await artist(url)));
  }
  const fields = { title: '林中听风测试', description: '墨线穿过<枝叶>。', placement: '手臂' };
  await artist(path, 'PATCH', { status: 'published', consent: true }, [400, 422]);
  await artist(path, 'PATCH', { ...fields, status: 'published', consent: false }, [400, 422]);
  await artist(path, 'PATCH', { ...fields, status: 'published', consent: true });
  for (const page of ['/photos.html', '/portfolio.html', '/portfolio.html?artist=' + profile.id]) {
    const html = await guest(page);
    assert.ok(html.includes(fields.title) && html.includes('墨线穿过&lt;枝叶&gt;。'));
    assert.match(html, /<span class="work-artist">山岚<\/span>/);
  }
  assert.ok(!(await guest('/designs.html')).includes(fields.title));
  assert.ok(!(await guest('/portfolio.html?artist=' + user.id)).includes(fields.title));
  assert.ok(Buffer.isBuffer(await guest(work.image)));
  assert.ok(!(await guest('/')).includes(work.thumb));
  assert.ok(Buffer.isBuffer(await guest(work.thumb)));
  await artist(path, 'PATCH', { status: 'archived' });
  assert.ok(!(await guest('/portfolio.html')).includes(fields.title));
  await guest(work.thumb, 'GET', null, [401, 403, 404]);
  await artist(path, 'PATCH', { status: 'trash' });
  assert.equal((await artist(path, 'PATCH', { status: 'draft' })).work.status, 'draft');
  await admin('/api/artists/' + profile.id, 'PATCH', { active: false });
  await artist('/api/studio', 'GET', null, [401, 403]);
  await guest('/api/login', 'POST', { username: member.username, password: member.password }, [401, 403]);
});

test('设计稿只存原图与一张预览，小图不放大', async t => {
  const { client, dir } = await fixture(t);
  const admin = client();
  await admin('/api/login', 'POST', owner);
  for (const [file, type] of [['images/zhimo/designs/li-xiang.jpeg', 'image/jpeg'], ['assets/fan.png', 'image/png']]) {
    const form = await photo(file, type);
    form.set('kind', 'design');
    const { work } = await admin('/api/works', 'POST', form);
    const files = await readdir(join(dir, dirname(work.image)));
    assert.deepEqual(files.sort(), [basename(work.image), 'thumb.webp']);
    assert.equal(work.cover, '');
    assert.equal(work.coverSmall, '');
    assert.equal(work.srcset, '');
    const thumb = await sharp(await admin(work.thumb)).metadata();
    assert.equal(thumb.width, Math.min(640, work.width));
    assert.equal(thumb.height, Math.round(thumb.width * work.height / work.width));
  }
});

test('PNG 和 WebP 可生成缩略图，伪装成图片的文本被拒绝', async t => {
  const { client } = await fixture(t);
  const admin = client();
  const { user } = await admin('/api/login', 'POST', owner);
  const avatar = new Blob([await readFile(join(root, 'images/zhimo/portrait.jpg'))], { type: 'image/jpeg' });
  const saved = await admin('/api/artists/' + user.id + '/avatar', 'POST', avatar);
  assert.ok(Buffer.isBuffer(await client()(saved.artist.avatar)));
  const webp = require('../public.cjs').seed().works[0].thumb;
  assert.match(webp, /^\/assets\/previews\/.*\.webp$/);
  for (const [file, type] of [['assets/fan.png', 'image/png'], [webp, 'image/webp']]) {
    const { work } = await admin('/api/works', 'POST', await photo(file, type));
    const thumb = await admin(work.thumb);
    assert.equal(thumb.toString('ascii', 8, 12), 'WEBP');
  }
  const invalid = new FormData();
  invalid.set('file', new Blob(['not an image'], { type: 'image/png' }), 'invalid.png');
  invalid.set('status', 'draft');
  invalid.set('kind', 'photo');
  await admin('/api/works', 'POST', invalid, [400, 415, 422]);
});
