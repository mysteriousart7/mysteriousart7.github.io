'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { renderPage } = require('../render.cjs');

const page = name => readFileSync(join(__dirname, '../..', name + '.html'), 'utf8');
const cards = html => [...html.matchAll(/<a class="piece" [\s\S]*?<\/a>/g)].map(match => match[0]);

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
  catalog.works.unshift({...catalog.works[0], id:'sample',artistId:'yuqi',title:'朱鱼入澜',
    date:'2026-07-06',image,thumb,srcset:''});
  const html = render('/photos.html',catalog);
  assert.match(html, /<strong>朱鱼入澜<\/strong><span class="work-artist">与栖<\/span>/);
  assert.ok(html.includes('href="' + image + '"') && !html.includes('src="' + image + '"'));
  assert.ok(html.includes('src="' + thumb + '"'));
  assert.ok(render('/artist.html',catalog).includes('src="' + portrait + '"'));
  assert.equal(cards(html).length,5);
  const filtered = render('/portfolio.html',catalog,new URLSearchParams('artist=yuqi'));
  assert.equal(cards(filtered).length,1);
  assert.ok(filtered.includes('datetime="2026-07-06"'));
  for (const bad of [thumb+'&token=private', portrait.replace('/avatar','/full'), base+'../api', image.replace('work/','artist/')]) {
    assert.equal(safeImage(bad),false);
  }
  assert.ok(!render('/',catalog).includes('朱鱼入澜'));
});
