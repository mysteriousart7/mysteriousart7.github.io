'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pages } = require('../../scripts/page-data.cjs');

test('公开页面的主导航与登录入口一致，仅当前栏目高亮', () => {
  let template;
  for (const path of Object.keys(pages)) {
    const name = path === '/' ? 'index.html' : path.slice(1);
    const html = readFileSync(join(__dirname, '../..', name), 'utf8');
    const header = html.match(/<header class="masthead">[\s\S]*?<\/header>/)?.[0];
    assert.ok(header, name);
    assert.equal(header.match(/class="artist-login"/g)?.length, 1, name);
    assert.match(header, /<a class="artist-login" href="\/admin\/">[\s\S]*?纹身师登录\s*<\/a>/, name);
    const current = [...header.matchAll(/href="\.\/([^"]+)" aria-current="page"/g)].map(m => m[1]);
    assert.deepEqual(current, name === 'portfolio.html' ? [] : [name], name);
    const shared = header.replace(' aria-current="page"', '').replace(/\s+/g, ' ');
    template ??= shared;
    assert.equal(shared, template, name);
  }
});
