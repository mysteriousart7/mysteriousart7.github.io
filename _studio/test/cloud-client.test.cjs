'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = buildSync({
  entryPoints: [join(__dirname, '../ui/cloud.js')], bundle: true, write: false,
  format: 'cjs', platform: 'browser', external: ['@supabase/supabase-js']
}).outputFiles[0].text;

function fixture({width=1600, height=2400, encode} = {}) {
  let session = null;
  const calls = [];
  const auth = {
    async getSession() { return { data: { session } }; },
    async setSession(next) { session = next; return {}; },
    async signOut() { session = null; return {}; }
  };
  const module = {exports:{}};
  const dimensions = [];
  const api = {
    module, Blob, FormData, sessionStorage: {},
    __SUPABASE_URL__: 'https://studio.example.test', __SUPABASE_PUBLISHABLE_KEY__: 'public-test-only',
    require(name) {
      assert.equal(name, '@supabase/supabase-js');
      return { createClient: () => ({auth}) };
    },
    async fetch(url, request) {
      calls.push({url, ...request});
      if (url.endsWith('/public')) return Response.json({
        artists:[{id:'yuqi', name:'与栖'}],
        works:[{artistId:'yuqi', kind:'photo', title:'风', image:'/images/photo.jpg'}, {kind:'design'}]
      });
      if (url.endsWith('/login') || url.endsWith('/password')) {
        return Response.json({ user:{id:'yuqi'}, session:{access_token:'test-' + calls.length, refresh_token:'test'} });
      }
      return Response.json({ok:true});
    },
    async createImageBitmap() { return {width, height, close() {}}; },
    document: { createElement(name) {
      assert.equal(name, 'canvas');
      return {
        getContext: () => ({fillRect() {}, drawImage() {}}),
        toBlob(cb, type, quality) {
          dimensions.push([this.width, this.height]);
          cb(encode ? encode(type, quality, this.width) : new Blob(['processed'], {type}));
        }
      };
    }}
  };
  runInNewContext(source, api);
  return {call:module.exports.cloudApi, calls, dimensions};
}

test('云端登录、改密码、退出使用对应会话，公开预览不传登录凭证', async () => {
  const { call, calls } = fixture();
  const view = await call('session','GET');
  assert.equal(view.covers.length, 1);
  assert.equal(view.covers[0].author, '与栖');
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[0].headers.apikey, 'public-test-only');
  const login = await call('login', 'POST', {username:'yuqi', password:'test-only'});
  assert.equal(login.session, undefined);
  await call('password', 'POST', {currentPassword:'test-only', password:'test-updated'});
  assert.equal(calls[2].headers.Authorization, 'Bearer test-2');
  await call('studio', 'GET');
  assert.equal(calls[3].headers.Authorization, 'Bearer test-3');
  await call('logout', 'POST');
  assert.equal((await call('session','GET')).user, null);
});

test('云端上传重编码原图、缩略图与头像，只改作品文字时直接提交 JSON', async () => {
  const { call, calls, dimensions } = fixture();
  const input = new Blob(['private-original'], {type:'image/png'});
  const data = new FormData();
  data.set('file', input, 'untouched.png');
  data.set('title','花间');
  await call('works','POST', data);
  const form = calls[0].body;
  assert.equal(form.get('title'), '花间');
  assert.equal(form.get('width'), '1600');
  assert.equal(form.get('height'), '2400');
  assert.equal(form.get('thumb').type, 'image/jpeg');
  assert.equal(await form.get('file').text(), 'processed');
  for (const field of ['coverSmall', 'cover']) {
    assert.equal(form.get(field).type, 'image/webp');
    assert.equal(form.get(field).name, field + '.webp');
  }
  await call('artists/yuqi/avatar', 'POST', input);
  assert.equal(calls[1].body.type, 'image/jpeg');
  assert.deepEqual(dimensions, [[1600,2400],[427,640],[900,1350],[1600,2400],[667,1000]]);
  data.delete('file');
  await call('works/1', 'PATCH', data);
  assert.deepEqual(JSON.parse(calls[2].body), {title:'花间'});
});

function artwork() {
  const form = new FormData();
  form.set('kind', 'photo');
  form.set('file', new Blob(['source'], {type:'image/heic'}), 'original.heic');
  return form;
}

test('设计稿不生成首页封面', async () => {
  const { call, calls } = fixture();
  const data = artwork();
  data.set('kind', 'design');
  await call('works','POST', data);
  assert.ok(!calls[0].body.has('cover') && !calls[0].body.has('coverSmall'));
});

test('实拍替换图片时生成两档封面，兼容不支持 WebP 的浏览器', async () => {
  const { call, calls, dimensions } = fixture({
    width:1200, height:3600,
    encode: type => new Blob(['converted'], {type:type === 'image/webp' ? 'image/png' : type})
  });
  await call('works/1','PATCH',artwork());
  const form = calls[0].body;
  assert.equal(form.get('kind'), 'photo');
  for (const field of ['coverSmall','cover']) {
    assert.equal(form.get(field).type, 'image/jpeg');
    assert.equal(form.get(field).name, field + '.jpg');
  }
  assert.deepEqual(dimensions.slice(2), [[480,1440],[480,1440],[800,2400],[800,2400]]);
});

test('小图不放大，封面过大时仅缩小封面，保持展示原图尺寸', async () => {
  const small = fixture({width:200, height:300});
  await small.call('works','POST',artwork());
  assert.ok(small.dimensions.every(([w,h]) => w===200 && h===300));
  const big = fixture({width:3200, height:1600, encode(type, quality, width) {
    if (type === 'image/webp') assert.equal(quality, width === 900 ? .8 : .83);
    return new Blob([type === 'image/webp' && width > 1300 ? new Uint8Array(1024**2+1) : 'processed'], {type});
  }});
  await big.call('works','POST',artwork());
  assert.deepEqual(big.dimensions, [[3200,1600],[640,320],[900,450],[1600,800],[1280,640]]);
  assert.equal(big.calls[0].body.get('width'), '3200');
  assert.ok(big.calls[0].body.get('cover').size < 1024**2);
});

test('封面单张或整份表单超出上限时不会发起上传', async () => {
  const oversized = fixture({encode:type => new Blob([new Uint8Array(1024**2+1)],{type})});
  await assert.rejects(oversized.call('works','POST',artwork()), /轻量封面/);
  assert.equal(oversized.calls.length, 0);
  const sum = fixture({encode:(type,q) => new Blob([new Uint8Array((q===.94 ? 20 : 1)*1024**2)],{type})});
  await assert.rejects(sum.call('works','POST',artwork()), /合计过大/);
  assert.equal(sum.calls.length, 0);
});
