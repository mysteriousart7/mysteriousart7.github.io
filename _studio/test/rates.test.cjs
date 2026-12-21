'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { seed, render } = require('../public.cjs');
const { rates, formatRate, largeWorkNote } = require('../../scripts/rates.cjs');

function listedRates(html) {
  const items = [...html.matchAll(/<article class="artist-card" id="artist-([\w-]+)">([\s\S]*?)<\/article>/g)];
  return Object.fromEntries(items.map(([, id, card]) => {
    const price = card.match(/<div class="artist-rate" data-rate="([\w-]+)">([^<]+)<\/div>/);
    if (!price) return [id, ''];
    assert.equal(price[1], id);
    assert.match(card.slice(0, price.index), /<div class="prose">[\s\S]*?<\/div>\s*$/, id + ' 的时薪应紧跟在简介下方');
    return [id, price[2]];
  }));
}

test('纹身师的时薪匹配个人档案，静态、动态与筛选后的页面一致', () => {
  const source = readFileSync(join(__dirname, '../../artist.html'), 'utf8');
  const catalog = seed();
  const expected = {zhimo:2000, uu:1800, muheng:1500, yuqi:1400};
  const labels = {};
  for (const [id, price] of Object.entries(expected)) {
    assert.equal(rates[id], price);
    labels[id] = formatRate(id);
    assert.equal(labels[id], '人民币 ' + price + ' 元/小时');
    const filtered = render('/artist.html', catalog, new URLSearchParams({ artist: id }));
    assert.deepEqual(listedRates(filtered), { [id]: labels[id] });
    assert.ok(filtered.includes('data-rate="' + id + '"'));
    assert.ok(filtered.includes(largeWorkNote));
    assert.match(filtered, /href="\.\/index\.html#contact"/);
    assert.ok(!catalog.artists.find(a => a.id === id).bio.includes(labels[id]));
  }
  for (const html of [source, render('/artist.html', catalog)]) {
    assert.deepEqual(listedRates(html), labels);
    assert.equal(html.match(/class="artist-pricing"/g)?.length, 1);
  }
});

test('时薪跟随纹身师编号，新增纹身师不会沿用同名档案的价格', () => {
  const catalog = seed();
  const artist = catalog.artists.find(a => a.id === 'yuqi');
  catalog.artists.push({...artist, id:'other'});
  artist.name = '新艺名';
  const prices = listedRates(render('/artist.html', catalog));
  assert.equal(prices.yuqi, formatRate('yuqi'));
  assert.equal(prices.other, '');
});

test('常见问题的价格、个人页链接和大图说明与纹身师页一致', () => {
  const faq = readFileSync(join(__dirname, '../../faq.html'), 'utf8');
  for (const [id, name] of Object.entries({zhimo:'之墨', uu:'UU', muheng:'目恒', yuqi:'与栖'})) {
    assert.ok(faq.includes(`href="./artist.html?artist=${id}">${name}</a></dt> <dd data-rate="${id}">${formatRate(id)}</dd>`));
  }
  assert.ok(faq.includes(largeWorkNote));
  assert.ok(faq.includes('href="./index.html#contact"'));
});
