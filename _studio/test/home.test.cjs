'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { seed, render } = require('../public.cjs');

const source = file => readFileSync(join(__dirname, '../..', file), 'utf8');
const pool = html => JSON.parse(html.match(/<script type="application\/json" id="home-photos">(.*?)<\/script>/s)[1]);

test('首页公开登录入口，静态和动态页面的封面都取自实拍', () => {
  const initial = seed();
  assert.deepEqual(initial.artists.filter(a => a.role === 'admin').map(a => a.id), ['yuqi']);
  assert.ok(initial.artists.every(a => a.username === '' && !('email' in a)));
  const photos = initial.works.filter(w => w.kind === 'photo');
  assert.deepEqual(photos.map(w => w.title), ['银杏知秋']);
  for (const html of [source('index.html'), render('/', initial)]) {
    assert.match(html, /<a class="artist-login" href="\/admin\/">[\s\S]*?纹身师登录\s*<\/a>/);
    assert.doesNotMatch(html, /rel="preload"[^>]+as="image"/);
    assert.deepEqual(pool(html).map(p => p.id), photos.map(w => w.id));
    for (const [i, cover] of pool(html).entries()) {
      assert.equal(cover.image.replace(/^\./, ''), photos[i].thumb);
      assert.equal(cover.small, cover.image);
      for (const url of [cover.image, cover.small]) {
        assert.ok(readFileSync(join(__dirname, '../..', url)).length < readFileSync(join(__dirname, '../..', photos[i].image)).length);
      }
    }
    assert.match(html, /<noscript><img src="[^"]+" alt="[^"]+"/);
  }
});

test('首页只选之墨的已发布实拍，其他纹身师、停用、草稿、设计稿不出现在清单或备用图', () => {
  const { artists, works } = seed();
  const first = works.find(w => w.kind === 'photo');
  const published = { ...first, title: '梅</script><img>', artistId: 'zhimo', image: '/media/1/photo.jpg',
    cover: '/media/1/cover.webp', coverSmall: '/media/1/cover-small.webp' };
  artists.find(a => a.id === first.artistId).active = false;
  const hidden = [...works,
    { ...published, title: '草稿', status: 'draft' },
    { ...published, title: '草图', kind: 'design', featured: true }];
  const empty = render('/', { artists, works: hidden });
  assert.deepEqual(pool(empty), []);
  assert.doesNotMatch(empty, /<noscript>|草稿|草图|墨鹿流金|\/images\/zhimo/);
  assert.ok(empty.includes('class="hero-caption" hidden'));
  artists.find(a => a.id === first.artistId).active = true;
  const html = render('/', { artists, works: [...hidden.slice(-2), published, {...published, artistId:'yuqi', id:'other'}] });
  assert.deepEqual(pool(html), [{ id: published.id, title: published.title, artist: '之墨', description: published.description,
    image: published.cover, small: published.coverSmall }]);
  assert.ok(!html.includes(published.title));
  assert.match(html, /之墨的纹身实拍《梅&lt;\/script&gt;&lt;img&gt;》/);
});

// Run the actual browser script with only the DOM facilities used on the home page.
function refresh(photos, sessionStorage, {mobile = false, loading = false, fetch} = {}) {
  const title = {}, artist = {}, view = {requests: []};
  const elements = {
    '#home-photos': { textContent: JSON.stringify(photos) },
    '.hero-image': { append(image) { view.image = image; image.parentNode = this; } },
    '.hero-caption': { querySelectorAll: () => [title, artist] }
  };
  const document = {
    readyState: loading ? 'loading' : 'interactive',
    addEventListener(name, mount) { assert.equal(name, 'readystatechange'); view.mount = mount; },
    querySelector: key => elements[key]
  };
  runInNewContext(source('cover.js'), {
    document, sessionStorage, Image: class {
      set src(value) { view.requests.push(value); }
      get src() { return view.requests.at(-1); }
    }, location: {}, Math: { floor: Math.floor, random: () => 0 },
    window: {matchMedia: () => ({matches: mobile})}, fetch, AbortController,
    __COVERS_URL__: fetch ? 'https://test.example/covers' : '',
    require: () => require('../../scripts/cover-catalog.cjs'),
    setTimeout(callback, ms) { if (ms === 4500) view.stalled = callback; }, clearTimeout() {}
  });
  return { view, title, artist, caption: elements['.hero-caption'] };
}

test('未填写简介时首页封面说明只保留署名和作品名称', () => {
  const {artists, works} = seed();
  const work = {...works.find(w => w.kind === 'photo'), description:'', placement:''};
  const html = render('/',{artists,works:[work]});
  const label = '之墨的纹身实拍《' + work.title + '》';
  assert.ok(html.includes('alt="' + label + '"'));
  assert.equal(refresh(pool(html), new Map()).view.image.alt, label);
});

test('刷新避开上一幅，封面加载失败时自动更换，预载、图像说明与署名保持一致', () => {
  let saved;
  const storage = { getItem: () => saved, setItem(_, value) { saved = value; } };
  const photos = [
    {id:'one', title:'山', artist:'之墨', description:'青山', image:'/one.webp', small:'/one.webp'},
    {id:'two', title:'水', artist:'UU', description:'流水', image:'/two.webp', small:'/two.webp'}
  ];
  const check = ({ view, title, artist }, photo) => {
    assert.equal(view.image.fetchPriority, 'high');
    assert.equal(view.image.src, photo.image);
    assert.equal(title.textContent, photo.title);
    assert.equal(artist.textContent, photo.artist);
    assert.equal(view.image.alt, photo.artist + '的纹身实拍《' + photo.title + '》，' + photo.description);
  };
  check(refresh(photos, storage), photos[0]);
  const next = refresh(photos, storage);
  check(next, photos[1]);
  next.view.image.onerror();
  check(next, photos[0]);
  check(refresh(photos.slice(0, 1), storage), photos[0]);
  check(refresh(photos, undefined), photos[0]);
});

test('在解析完网页之前只请求一张手机封面，后台更新署名无需重新下载', async () => {
  const photos = pool(source('index.html'));
  let calls = 0;
  const { view, title, artist } = refresh(photos, null, {mobile:true, loading:true, fetch: async (url, options) => {
    calls++;
    assert.equal(options.credentials, 'omit');
    return Response.json({photos: [{...photos[0], image:'/images/zhimo/photos/test.jpeg', title:'秋', artist:'目恒'}]});
  }});
  assert.deepEqual(view.requests, [photos[0].small]);
  assert.equal(calls, 0);
  view.mount();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.deepEqual(view.requests, [photos[0].small]);
  assert.equal(title.textContent, '秋');
  assert.equal(artist.textContent, '目恒');
});

test('云端慢响应切回本地，撤回封面后清空，接口不可用时保留静态内容', async () => {
  const local = pool(source('index.html'))[0];
  const base = 'https://test.example/covers/xyz/';
  const version = '?v=11111111-1234-1234-1234-111111111111';
  const cloud = {...local, id:'xyz', image:base+'large'+version, small:base+'small'+version};
  const {view} = refresh([cloud,local], null, {fetch: async () => { throw Error('offline'); }});
  assert.deepEqual(view.requests, [cloud.image]);
  view.stalled();
  assert.deepEqual(view.requests, [cloud.image, local.image]);
  const {caption} = refresh([local], null, {fetch:async () => Response.json({photos:[]})});
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(caption.hidden);
  assert.deepEqual(view.requests, [cloud.image, local.image]);
});

test('之墨的新实拍下次访问即可随机展示，清单拒绝签名原图和外部地址', async () => {
  const local = pool(source('index.html'))[0];
  const base = 'https://test.example/covers/xyz/';
  const version = '?v=11111111-1234-1234-1234-111111111111';
  const cloud = {...local, artist:'之墨', id:'xyz', image:base+'large'+version, small:base+'small'+version};
  const rows = [cloud, {...local, image:'/images/zhimo/photos/test.jpeg'}];
  const cache = new Map();
  const storage = { getItem:key => cache.get(key) ?? null, setItem:(key, value) => cache.set(key,value) };
  const fetch = async () => Response.json({photos:rows});
  const first = refresh([local], storage, {fetch});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(first.view.requests, [local.image]);
  const next = refresh([local], storage, {fetch, mobile:true});
  assert.deepEqual(next.view.requests, [cloud.small]);
  assert.equal(next.artist.textContent, cloud.artist);
  const normalize = require('../../scripts/cover-catalog.cjs');
  for (const image of [cloud.image+'&token=private','https://other.invalid/example.webp','storage:private/full.jpg']) {
    assert.throws(() => normalize([{...cloud,image}], [local], 'https://test.example/covers'));
  }
});
