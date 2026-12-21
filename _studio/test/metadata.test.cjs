'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { withMetadata } = require('../../scripts/metadata.cjs');
const { seed, render } = require('../public.cjs');

const source = file => readFileSync(join(__dirname, '../..', file), 'utf8');
const structured = html => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
const page = html => structured(html).find(node => node['@id'].endsWith('#page'));

test('六个公开页面对应六个规范网址，重复生成不改变正文或累积标签', () => {
  const titles = new Set(), descriptions = new Set();
  const sitemap = source('sitemap.xml');
  const locations = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.equal(locations.length, 6);
  assert.match(source('robots.txt'), /Sitemap: https:\/\/ma-tattoo\.com\/sitemap\.xml/);
  for (const file of ['index.html', 'photos.html', 'designs.html', 'portfolio.html', 'artist.html', 'faq.html']) {
    const raw = source(file);
    const html = withMetadata('/' + file, raw);
    const canonical = 'https://ma-tattoo.com/' + (file === 'index.html' ? '' : file);
    assert.ok(locations.includes(canonical));
    assert.equal(withMetadata('/' + file, html), html);
    assert.equal(html.split('</head>')[1], raw.split('</head>')[1]);
    for (const tag of ['<title>', 'name="description"', 'rel="canonical"', 'property="og:image"', 'name="twitter:card"', 'application/ld+json']) {
      assert.equal(html.split(tag).length, 2, file + ' ' + tag);
    }
    assert.ok(html.includes('rel="canonical" href="' + canonical + '"'));
    assert.equal(page(html).url, canonical);
    titles.add(page(html).name);
    descriptions.add(page(html).description);
  }
  assert.equal(titles.size, 6);
  assert.equal(descriptions.size, 6);
  assert.equal(withMetadata('/', source('index.html')), withMetadata('/index.html', source('index.html')));
  assert.equal(withMetadata('/admin/', '<head></head>'), '<head></head>');
});

test('纹身师结构化资料与公开名单一致，不把占位图当作肖像', () => {
  const raw = source('artist.html');
  const team = page(withMetadata('/artist.html', raw)).mainEntity;
  assert.deepEqual(team.map(person => person.name), [...raw.matchAll(/<h2>(.*?)<\/h2>/g)].map(match => match[1]));
  assert.ok(team.length >= 4);
  for (const artist of team) {
    assert.ok(raw.includes('id="' + artist['@id'].split('#')[1] + '"'));
    if (artist.image) assert.ok(artist.image.startsWith('https://ma-tattoo.com/images/'));
  }
});

test('问答与作品数据取自访客实际看到的内容', () => {
  const faq = page(withMetadata('/faq.html', source('faq.html')));
  assert.equal(faq['@type'], 'FAQPage');
  assert.equal(faq.mainEntity.length, 6);
  assert.match(faq.mainEntity[0].acceptedAnswer.text, /图案和颜色、具体部位、大致尺寸和方便到店的时间告诉我们/);
  assert.match(faq.mainEntity[3].acceptedAnswer.text, /和我们沟通构图后/);
  assert.match(faq.mainEntity[4].name, /收学徒/);
  assert.match(faq.mainEntity[4].acceptedAnswer.text, /人民币 20,000 元.*线上.*线下/);
  assert.match(faq.mainEntity[5].name, /纹身师.*驻店/);
  assert.match(faq.mainEntity[5].acceptedAnswer.text, /面议/);
  assert.doesNotMatch(faq.mainEntity[5].acceptedAnswer.text, /联系我们/);

  for (const file of ['photos.html', 'designs.html', 'portfolio.html']) {
    const html = source(file);
    const list = page(withMetadata('/' + file, html)).mainEntity;
    assert.ok(!Object.hasOwn(list, 'numberOfItems'));
    assert.equal(list.itemListElement.length, html.match(/<a class="piece"/g).length);
    for (const { item } of list.itemListElement) {
      assert.ok(item.name && item.description && item.creator.name);
      assert.ok(html.includes('<span class="work-artist">' + item.creator.name + '</span>'));
      assert.ok(item.dateCreated && html.includes('datetime="' + item.dateCreated + '"'));
      assert.ok(item.image.startsWith('https://ma-tattoo.com/images/'));
      assert.equal(item.keywords.length, 1);
      assert.ok(html.includes('<small>' + item.keywords[0] + '</small>'));
    }
  }
});

test('作品无简介或部位时省略空字段，仍显示日期和署名', () => {
  const {artists, works} = seed();
  const work = {...works[0], description:'', placement:''};
  const html = render('/portfolio.html',{artists,works:[work]});
  const item = page(html).mainEntity.itemListElement[0].item;
  assert.equal(item.name, work.title);
  assert.equal(item.creator.name, '之墨');
  assert.ok(!('keywords' in item || 'description' in item));
  assert.match(html, /class="work-details"><time datetime="/);
  assert.doesNotMatch(html, /<small><\/small>/);
  work.date = '';
  assert.doesNotMatch(render('/portfolio.html',{artists,works:[work]}),/class="work-details"/);
});

test('公开存储图支持作品、缩略图与肖像，临时签名地址不写进搜索信息', () => {
  const base = 'https://dpnehieoqdnxeaqdmrqp.supabase.co/storage/v1/object/';
  const photo = base + 'public/gallery/photo.jpg';
  const thumb = base + 'public/gallery/thumb.webp';
  const avatar = base + 'public/gallery/portrait.jpg';
  const { artists, works } = seed();
  artists[0].avatar = avatar;
  const example = { ...works[0], image: photo, thumb, srcset: thumb + ' 320w' };
  const data = { artists, works: [example] };
  const gallery = render('/photos.html', data);
  assert.ok(gallery.includes('href="' + photo + '"'));
  assert.ok(gallery.includes('src="' + thumb + '" srcset="' + thumb + ' 320w"'));
  const [entry] = page(gallery).mainEntity.itemListElement;
  assert.equal(entry.item.image, photo);
  assert.equal(page(render('/artist.html', data)).mainEntity[0].image, avatar);
  example.image = base + 'sign/gallery/photo.jpg?token=example';
  const signed = render('/photos.html', data);
  assert.ok(signed.includes('href="' + example.image + '"'));
  assert.ok(!JSON.stringify(structured(signed)).includes('token='));
  for (const unsafe of ['//elsewhere.test/img', 'javascript:alert(1)', base.replace('.co/', '.co.elsewhere.test/'),
    base.replace('https:', 'http:'), base + '%2e%2e/external', base.replace('object/', 'other/')]) {
    artists[0].avatar = example.image = unsafe;
    assert.ok(!render('/artist.html', data).includes(unsafe));
    assert.ok(!render('/', data).includes(unsafe));
    assert.equal(page(render('/photos.html', data)).mainEntity.itemListElement.length, 0);
  }
});

test('动态渲染移除不可见作品与旧资料，艺名和作品文本不能跳出 JSON-LD', () => {
  const catalog = withMetadata('/photos.html', source('photos.html'));
  const empty = withMetadata('/photos.html', catalog.replace(/<main[\s\S]*?<\/main>/, '<main></main>'));
  assert.equal(page(empty).mainEntity.itemListElement.length, 0);
  assert.ok(!empty.includes(page(catalog).mainEntity.itemListElement[0].item.name));
  const names = '<article class="artist-card" id="artist-uu"><h2>UU &amp; &lt;/script&gt;&lt;script&gt;</h2></article>';
  const people = withMetadata('/artist.html', '<head></head><body>' + names + '</body>');
  assert.equal(page(people).mainEntity[0].name, 'UU & </script><script>');
  assert.equal(people.match(/<\/script>/g).length, 1);
  assert.ok(!people.includes('portrait.jpg'));
});
