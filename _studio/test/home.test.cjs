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
  for (const html of [source('index.html'), render('/', initial)]) {
    assert.match(html, /<a class="artist-login" href="\/admin\/">[\s\S]*?纹身师登录\s*<\/a>/);
    assert.doesNotMatch(html, /rel="preload"[^>]+as="image"/);
    assert.deepEqual(pool(html).map(p => p.image.replace(/^\./, '')), photos.map(w => w.image));
    assert.match(html, /<noscript><img src="[^"]+" alt="[^"]+"/);
  }
});

test('停用、草稿、设计稿不出现在封面清单或备用图', () => {
  const { artists, works } = seed();
  const first = works[0];
  const published = { ...first, title: '梅</script><img>', artistId: 'yuqi', image: '/media/1/photo.jpg' };
  artists.find(a => a.id === first.artistId).active = false;
  const hidden = [...works,
    { ...published, title: '草稿', status: 'draft' },
    { ...published, title: '草图', kind: 'design', featured: true }];
  const empty = render('/', { artists, works: hidden });
  assert.deepEqual(pool(empty), []);
  assert.doesNotMatch(empty, /<noscript>|草稿|草图|墨鹿流金|\/images\/zhimo/);
  assert.ok(empty.includes('class="hero-caption" hidden'));
  const html = render('/', { artists, works: [...hidden, published] });
  assert.deepEqual(pool(html), [{ title: published.title, artist: '与栖', description: published.description, image: published.image }]);
  assert.ok(!html.includes(published.title));
  assert.match(html, /与栖的纹身实拍《梅&lt;\/script&gt;&lt;img&gt;》/);
});

// Run the actual browser script with only the DOM facilities used on the home page.
function refresh(photos, sessionStorage) {
  const title = {}, artist = {}, view = {};
  const events = { addEventListener() {}, classList: { toggle() {} } };
  const elements = {
    '.masthead': events, '.menu-button': events,
    '#home-photos': { textContent: JSON.stringify(photos) },
    '.hero-image': { append(image) { view.image = image; } },
    '.hero-caption': { querySelectorAll: () => [title, artist] }
  };
  const document = {
    ...events, body: { classList: { contains: () => true } },
    head: { append(link) { view.preload = link; } },
    createElement: () => ({}), querySelector: key => elements[key]
  };
  runInNewContext(source('script.js'), {
    document, sessionStorage, Image: class {}, location: {}, Math: { floor: Math.floor, random: () => 0 },
    window: { ...events, matchMedia: () => events }
  });
  return { view, title, artist };
}

test('刷新避开上一幅，封面加载失败时自动更换，预载、图像说明与署名保持一致', () => {
  let saved;
  const storage = { getItem: () => saved, setItem(_, value) { saved = value; } };
  const photos = pool(source('index.html')).slice(0, 2);
  photos[1].artist = 'UU';
  const check = ({ view, title, artist }, photo) => {
    assert.equal(view.preload.href, photo.image);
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
