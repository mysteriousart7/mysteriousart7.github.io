'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { renderPage } = require('../render.cjs');

const page = name => readFileSync(join(__dirname, '../..', name + '.html'), 'utf8');
const cards = html => [...html.matchAll(/<a class="piece" [\s\S]*?<\/a>/g)].map(match => match[0]);
const mockups = [
  {title:'墨鹿流金', file:'mo-lu-liu-jin', id:'seed-6DC515BA'},
  {title:'花间', file:'hua-jian', id:'seed-EF62D09B'},
  {title:'观照', file:'guan-zhao', id:'seed-AF8412B2'}
];

test('三件 AI 上身效果图只在设计稿和全部作品的设计稿区展示，不进入实拍或首页', () => {
  const {render, seed} = require('../public.cjs');
  const catalog = seed();
  for (const html of [page('index'), render('/', catalog), page('photos'), render('/photos.html', catalog)]) {
    for (const {title, file} of mockups) {
      assert.ok(!html.includes(title) && !html.includes(file), title);
    }
  }
  for (const name of ['designs', 'portfolio']) {
    for (const html of [page(name), render('/' + name + '.html', catalog)]) {
      const designs = html.match(/<section id="designs"[\s\S]*?<\/section>/)[0];
      assert.equal(cards(html).filter(card => card.includes('class="work-mockup"')).length, mockups.length);
      for (const {title, file, id} of mockups) {
        const matches = cards(html).filter(card => card.includes('<strong>' + title + '</strong>'));
        assert.equal(matches.length, 1, name + ' ' + title);
        assert.ok(designs.includes(matches[0]));
        assert.ok(matches[0].includes('data-work-id="' + id + '"'));
        assert.ok(matches[0].includes('/images/zhimo/designs/' + file + '.jpeg"'));
        assert.match(matches[0], /<img [^>]*alt="[^"]*AI 上身效果图/);
        assert.match(matches[0], /aria-label="[^"]*AI 上身效果图/);
        assert.match(matches[0], /class="work-mockup"[^>]*>AI 上身效果图<\/span>/);
      }
    }
  }
});

test('旧目录按作品 ID 和旧实拍路径迁移三件设计稿，保留编辑和自行上传的图片', () => {
  const {refreshStaticPreviews} = require('../../scripts/page-data.cjs');
  const {works} = require('../public.cjs').seed();
  const saved = mockups.map(({id, file}) => ({
    id, artistId:'zhimo', kind:'photo', image:'/images/zhimo/photos/' + file + '.jpeg',
    thumb:'/assets/previews/old.webp', srcset:'old.webp 320w', description:'旧简介',
    title:'修改过的标题', date:'2025-03-16', status:'draft'
  }));
  const untouched = [
    {...saved[0], image:'/media/new/full.jpg', thumb:'/media/new/thumb.webp'},
    {...saved[1], id:'other'}
  ];
  const rows = structuredClone([...saved, ...untouched]);
  refreshStaticPreviews(rows, works);
  for (const [index, original] of saved.entries()) {
    const source = works.find(w => w.id === original.id);
    const row = rows[index];
    assert.equal(row.kind, 'design');
    assert.equal(row.image, source.image);
    assert.equal(row.thumb, source.thumb);
    assert.equal(row.srcset, '');
    assert.match(row.description, /旧简介.*AI 上身效果图/);
    assert.equal(row.title, original.title);
    assert.equal(row.date, original.date);
    assert.equal(row.status, original.status);
  }
  assert.deepEqual(rows.slice(saved.length), untouched);
});

test('首页兼容旧封面清单，跳过已移入设计稿的三件作品，仍拒绝未知静态封面', () => {
  const normalize = require('../../scripts/cover-catalog.cjs');
  const endpoint = 'https://test.example/covers';
  const local = JSON.parse(page('index').match(/id="home-photos">(.*?)<\/script>/s)[1]);
  const old = mockups.map(({id, file, title}) => ({
    id, title, artist:'之墨', description:'旧简介', image:'/images/zhimo/photos/' + file + '.jpeg'
  }));
  const photo = {...local[0], image:'/images/zhimo/photos/yin-xing-zhi-qiu.jpeg'};
  assert.deepEqual(normalize([...old, photo], local, endpoint), local);
  assert.throws(() => normalize([{...old[0], id:'other'}], local, endpoint));
  assert.throws(() => normalize([{...old[0], image:'/images/zhimo/photos/unknown.jpeg'}], local, endpoint));
});

test('缓存中的旧目录只更新相同原图的静态预览，后台更换的图片不受影响', () => {
  const {refreshStaticPreviews, portraitForSite} = require('../../scripts/page-data.cjs');
  const {works} = require('../public.cjs').seed();
  const saved = [{...works[0], thumb:'/old.webp', srcset:'old.webp 320w'},
    {...works[1], image:'/media/new/full.jpg', thumb:'/media/new/thumb.webp'}];
  refreshStaticPreviews(saved, works);
  assert.equal(saved[0].thumb, works[0].thumb);
  assert.equal(saved[0].srcset, '');
  assert.equal(saved[1].thumb, '/media/new/thumb.webp');
  const version = '01d2e877-9f2a-4ddd-9807-f8df04d9ab3a';
  const base = 'https://dpnehieoqdnxeaqdmrqp.supabase.co/';
  const avatar = base + 'functions/v1/studio/gallery/artist/yuqi/avatar?v=' + version;
  assert.equal(portraitForSite({id:'yuqi', avatar}), '/images/yuqi/portrait.webp');
  const signed = base + 'storage/v1/object/sign/studio-media/' + version + '/avatar.webp?token=example';
  assert.equal(portraitForSite({id:'yuqi', avatar:signed}), '/images/yuqi/portrait.webp');
  assert.equal(portraitForSite({id:'uu', avatar}), avatar);
  assert.equal(portraitForSite({id:'yuqi', avatar:''}), '');
  assert.equal(portraitForSite({id:'yuqi', avatar:avatar + '2'}), avatar + '2');
});

test('混合媒体只显示一张作品卡片，视频封面使用静态预览，详情按原顺序显示', () => {
  const {render, seed} = require('../public.cjs');
  const {visibleWorks} = require('../../scripts/page-data.cjs');
  const {artists, works} = seed();
  const media = [
    { type:'video', image:'/media/a/full.mp4', thumb:'/media/a/thumb.webp', width:640, height:360 },
    { type:'image', image:'/media/b/full.jpg', thumb:'/media/b/thumb.webp', width:900, height:1000 }
  ];
  const work = {...works[0], ...media[0], media, id:'mixed', title:'同一件作品'};
  for (const [name, kind] of [['photos','photo'],['designs','design'],['portfolio','photo']]) {
    const html = render('/'+name+'.html',{artists,works:[{...work,kind}]});
    const items = cards(html);
    assert.equal(items.length, 1);
    assert.match(items[0], /class="media-kind"[^>]*>含视频</);
    assert.match(items[0], /<img src="\/media\/a\/thumb.webp"/);
    assert.doesNotMatch(html, /src="\/media\/[ab]\/full/);
    const data = JSON.parse(items[0].match(/data-media="([^"]+)"/)[1].replaceAll('&quot;', '"'));
    assert.deepEqual(data, media.map(({type,image,thumb})=>({type,image,thumb})));
    assert.equal([...visibleWorks(html)][0].image,media[0].thumb);
    assert.match(html, /<video class="work-video" controls playsinline preload="none" hidden>/);
    assert.match(html, /class="viewer-media"/);
  }
  const home = render('/',{artists,works:[work]});
  assert.ok(home.includes(media[0].thumb));
  assert.ok(!home.includes(media[0].image));
});

test('修改封面后仍然更新第二张静态图的预览，保留视频和旧图顺序', () => {
  const {refreshStaticPreviews} = require('../../scripts/page-data.cjs');
  const source = require('../public.cjs').seed().works[0];
  const first = {type:'video', image:'/media/upload/full.webm', thumb:'/media/upload/thumb.webp'};
  const work = {...source, ...first, media:[{...first}, {type:'image', image:source.image, thumb:'/old.webp'}]};
  refreshStaticPreviews([work], [source]);
  assert.deepEqual(work.media[0], first);
  assert.equal(work.thumb, first.thumb);
  assert.equal(work.media[1].thumb, source.thumb);
  const cached = structuredClone(work);
  cached.media[1].thumb = '/obsolete.webp';
  refreshStaticPreviews([cached], [work]);
  assert.deepEqual(cached, work);
});

test('三处作品详情均内嵌原图，不显示数量或另开原图的链接', () => {
  const {render, seed} = require('../public.cjs');
  const data = seed();
  for (const name of ['photos', 'designs', 'portfolio']) {
    for (const html of [page(name), render('/' + name + '.html', data)]) {
      const dialog = html.match(/<dialog class="viewer"[\s\S]*?<\/dialog>/)[0];
      assert.match(dialog, /<img id="photo-large"/);
      assert.match(dialog, /class="photo-zoom"/);
      assert.doesNotMatch(dialog, /work-index|open-original|查看原尺寸|<a\s/);
      for (const card of cards(html)) {
        assert.match(card, /href="\.?\/images\/[^"]+\.(?:png|jpe?g)"/i);
        assert.match(card, /<img src="\.?\/assets\/previews\//);
      }
    }
  }
});

test('实拍、设计稿和全部作品的静态卡片都有同排署名、部位和日期', () => {
  for (const name of ['photos', 'designs', 'portfolio']) {
    const list = cards(page(name));
    assert.ok(list.length);
    for (const card of list) {
      assert.match(card, /class="work-heading"><strong>[^<]+<\/strong><span class="work-artist">[^<]+<\/span>/);
      assert.match(card, /class="work-details"><small>[^<]+<\/small><time datetime="\d{4}-\d\d-\d\d">\d{4}\.\d\d\.\d\d<\/time>/);
    }
  }
});

test('实拍和设计稿分别按新到旧排列，同日稳定排序，空日期置末，作者筛选后顺序不变', () => {
  const artists = [{id:'yuqi', name:'与栖'}, {id:'zhimo', name:'之墨'}];
  for (const kind of ['photo', 'design']) {
    const list = ['2025-11-05', '', '2026-02-01', '2026-02-01', '2026-01-17'];
    const works = list.map((date, index) => ({
      id:'art-' + index, artistId:index === 3 ? 'zhimo' : 'yuqi', kind, date, title:'作品' + index,
      width:900, height:1200, description:'简介', placement:'手臂', status:'published',
      image:'/images/work-' + index + '.jpg', thumb:'/images/thumb-' + index + '.webp'
    }));
    const name = kind + 's';
    const render = filter => cards(renderPage('/' + name + '.html', page(name), {artists, works}, new URLSearchParams(filter)));
    const titles = entries => entries.map(card => card.match(/<strong>([^<]+)<\/strong>/)[1]);
    const result = render('');
    assert.deepEqual(titles(result), ['作品2','作品3','作品4','作品0','作品1']);
    assert.match(result[0], /<time datetime="2026-02-01">2026\.02\.01<\/time>/);
    assert.match(result[1], /class="work-artist">之墨<\/span>/);
    assert.doesNotMatch(result.at(-1), /<time/);
    assert.deepEqual(titles(render('artist=yuqi')), ['作品2','作品4','作品0','作品1']);
    assert.deepEqual(works.map(w => w.date), list);
  }
});

test('发布快照含稳定缩略图，原图只作为链接，按艺名筛选后保留日期及署名', () => {
  const {render, seed} = require('../public.cjs');
  const {safeImage} = require('../../scripts/page-data.cjs');
  const catalog = seed();
  const base = 'https://dpnehieoqdnxeaqdmrqp.supabase.co/functions/v1/studio/gallery/';
  const version = '?v=11111111-1234-1234-1234-111111111111';
  const image = base + 'work/sample/full' + version;
  const thumb = base + 'work/sample/thumb' + version;
  const portrait = base + 'artist/yuqi/avatar' + version;
  catalog.artists.find(a => a.id === 'yuqi').avatar = portrait;
  catalog.works.unshift({...catalog.works.find(w => w.kind === 'photo'), id:'sample',artistId:'yuqi',title:'朱鱼入澜',
    date:'2026-07-06',image,thumb,srcset:''});
  const html = render('/photos.html',catalog);
  assert.match(html, /<strong>朱鱼入澜<\/strong><span class="work-artist">与栖<\/span>/);
  assert.ok(html.includes('href="' + image + '"') && !html.includes('src="' + image + '"'));
  assert.ok(html.includes('src="' + thumb + '"'));
  assert.ok(render('/artist.html',catalog).includes('src="' + portrait + '"'));
  assert.equal(cards(html).length,2);
  const filtered = render('/portfolio.html',catalog,new URLSearchParams('artist=yuqi'));
  assert.equal(cards(filtered).length,1);
  assert.ok(filtered.includes('datetime="2026-07-06"'));
  for (const bad of [thumb+'&token=private', portrait.replace('/avatar','/full'), base+'../api', image.replace('work/','artist/')]) {
    assert.equal(safeImage(bad),false);
  }
  assert.ok(!render('/',catalog).includes('朱鱼入澜'));
});
