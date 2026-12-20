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

function fixture() {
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
    async createImageBitmap() { return {width:1600, height:2400, close() {}}; },
    document: { createElement(name) {
      assert.equal(name, 'canvas');
      return {
        getContext: () => ({fillRect() {}, drawImage() {}}),
        toBlob(cb, type) {
          dimensions.push([this.width, this.height]);
          cb(new Blob(['processed'], {type}));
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
  await call('artists/yuqi/avatar', 'POST', input);
  assert.equal(calls[1].body.type, 'image/jpeg');
  assert.deepEqual(dimensions, [[1600,2400],[427,640],[667,1000]]);
  data.delete('file');
  await call('works/1', 'PATCH', data);
  assert.deepEqual(JSON.parse(calls[2].body), {title:'花间'});
});
