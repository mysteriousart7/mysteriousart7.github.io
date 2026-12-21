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

test('上传只发送脱敏原图与一张预览图，头像仍压缩，只改文字时直接提交 JSON', async () => {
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
  assert.deepEqual([...form].filter(([,v]) => v instanceof Blob).map(([k]) => k), ['file','thumb']);
  assert.equal(form.get('file').type, 'image/jpeg');
  assert.equal(await form.get('file').text(), 'processed');
  assert.equal(form.get('thumb').type, 'image/webp');
  assert.equal(form.get('thumb').name, 'thumb.webp');
  await call('artists/yuqi/avatar', 'POST', input);
  assert.equal(calls[1].body.type, 'image/webp');
  assert.deepEqual(dimensions, [[1600,2400],[427,640],[533,800]]);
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

test('设计稿只生成一张 WebP 预览图，最长边 640', async () => {
  for (const [width, height, preview] of [[1600,2400,[427,640]], [1200,3600,[213,640]]]) {
    const { call, calls, dimensions } = fixture({ width, height, encode(type, quality) {
      assert.equal(quality, type === 'image/webp' ? .76 : .94);
      return new Blob(['processed'], {type});
    }});
    const data = artwork();
    data.set('kind', 'design');
    await call('works','POST', data);
    assert.deepEqual(dimensions, [[width,height],preview]);
    assert.equal(calls[0].body.get('thumb').type, 'image/webp');
    assert.ok(!calls[0].body.has('cover') && !calls[0].body.has('coverSmall'));
  }
});

test('实拍替换图片时只生成一张预览图，兼容不支持 WebP 的浏览器', async () => {
  const { call, calls, dimensions } = fixture({
    width:1200, height:3600,
    encode: type => new Blob(['converted'], {type:type === 'image/webp' ? 'image/png' : type})
  });
  await call('works/1','PATCH',artwork());
  const form = calls[0].body;
  assert.equal(form.get('kind'), 'photo');
  assert.ok(!form.has('cover') && !form.has('coverSmall'));
  assert.equal(form.get('thumb').type, 'image/jpeg');
  assert.equal(form.get('thumb').name, 'thumb.jpg');
  assert.deepEqual(dimensions, [[1200,3600],[213,640],[213,640]]);
});

test('小图不放大，预览图过大时仅缩小预览图，保持展示原图尺寸', async () => {
  const small = fixture({width:200, height:300});
  await small.call('works','POST',artwork());
  assert.ok(small.dimensions.every(([w,h]) => w===200 && h===300));
  const big = fixture({width:3200, height:1600, encode(type, quality, width) {
    if (type === 'image/webp') assert.equal(quality, .79);
    return new Blob([type === 'image/webp' && width > 600 ? new Uint8Array(1024**2+1) : 'processed'], {type});
  }});
  await big.call('works','POST',artwork());
  assert.deepEqual(big.dimensions, [[3200,1600],[640,320],[512,256]]);
  assert.equal(big.calls[0].body.get('width'), '3200');
  assert.ok(big.calls[0].body.get('thumb').size <= 1024**2);
});

test('预览图单张或整份表单超出上限时不会发起上传', async () => {
  const oversized = fixture({encode:type => new Blob([new Uint8Array(1024**2+1)],{type})});
  await assert.rejects(oversized.call('works','POST',artwork()), /预览图/);
  assert.deepEqual(oversized.dimensions.slice(1), [[427,640],[341,512],[256,384],[171,256]]);
  assert.equal(oversized.calls.length, 0);
  const sum = fixture({encode:(type,q) => new Blob([new Uint8Array((q===.94 ? 20 : 1)*1024**2)],{type})});
  const data = artwork();
  data.set('description', 'x'.repeat(2 * 1024**2));
  await assert.rejects(sum.call('works','POST',data), /合计过大/);
  assert.equal(sum.calls.length, 0);
});

test('同一件作品混排旧图、视频和新图，云端只为新增图片转码，视频保留原文件和封面', async () => {
  const { call, calls, dimensions } = fixture();
  const data = new FormData();
  data.set('mediaOrder', '["new:0","old:1","new:1","new:2"]');
  data.set('mediaVersion', '4');
  data.set('date','2025-12-03');
  data.set('file0', new Blob(['clip'], {type:'video/mp4'}), 'private.mp4');
  data.set('thumb0', new Blob(['poster'], {type:'image/jpeg'}), 'thumb.jpg');
  data.set('file1', new Blob(['private-1'], {type:'image/png'}), 'a.png');
  data.set('file2', new Blob(['private-2'], {type:'image/jpeg'}), 'b.jpg');
  await call('works/1','PATCH',data);
  assert.equal(calls.length, 1);
  const form = calls[0].body;
  assert.equal(form.get('mediaOrder'), data.get('mediaOrder'));
  assert.equal(form.get('mediaVersion'), '4');
  assert.equal(form.get('date'),'2025-12-03');
  assert.equal(await form.get('file0').text(), 'clip');
  assert.equal(form.get('file0').name, 'full.mp4');
  assert.equal(await form.get('thumb0').text(), 'poster');
  assert.equal(form.get('thumb0').type, 'image/jpeg');
  assert.equal(form.get('file'), null);
  for (const index of [1,2]) {
    assert.equal(form.get('file' + index).type, 'image/jpeg');
    assert.equal(await form.get('file' + index).text(), 'processed');
    assert.equal(form.get('thumb' + index).type, 'image/webp');
    assert.equal(form.get('width' + index), '1600');
    assert.equal(form.get('height' + index), '2400');
  }
  assert.deepEqual(dimensions, [[1600,2400],[427,640],[1600,2400],[427,640]]);
  const reorder = new FormData();
  reorder.set('mediaOrder', '["old:3","old:0"]');
  reorder.set('mediaVersion','5');
  await call('works/1','PATCH',reorder);
  assert.deepEqual(JSON.parse(calls[1].body), Object.fromEntries(reorder));
});

test('视频没有合规封面或多图转码后合计超限时，云端不提交部分作品', async () => {
  const client = fixture();
  const data = new FormData();
  data.set('mediaOrder', '["new:0"]');
  data.set('file0', new Blob(['clip'], {type:'video/webm'}), 'a.webm');
  await assert.rejects(client.call('works','POST',data), /视频封面/);
  assert.equal(client.calls.length, 0);
  data.set('thumb0', new Blob(['poster'], {type:'image/jpeg'}), 'poster.jpg');
  await client.call('works','POST',data);
  assert.equal(client.calls[0].body.get('file0').type, 'video/webm');
  const large = fixture({encode:(type,q) => new Blob([q === .94 ? new Uint8Array(11 * 1024**2) : 'preview'],{type})});
  data.set('mediaOrder','["new:0","new:1","new:2"]');
  data.set('file1', new Blob(['a'], {type:'image/png'}), 'a.png');
  data.set('file2', new Blob(['b'], {type:'image/png'}), 'b.png');
  await assert.rejects(large.call('works','POST',data), /合计过大/);
  assert.equal(large.calls.length,0);
});
