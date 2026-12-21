'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('@supabase/supabase-js');
const { initializeCloudAdmin, configuration } = require('../init-cloud-admin.cjs');

// Exercise the installed SDK against a private in-memory transport. No env files
// or real Supabase credentials are involved, even when running the full suite.
function fixture(mode) {
  const calls = [];
  let created, inserted;
  const reply = (value, status = 200) => Response.json(value, { status });
  const mock = async (input, init) => {
    const url = new URL(input);
    const path = url.pathname;
    const body = init.body && JSON.parse(init.body);
    calls.push({ path, method: init.method, query: url.searchParams, body });
    if (path === '/rest/v1/studio_artists') return reply([{ id: 'yuqi', active: mode !== 'inactive' }]);
    if (path === '/auth/v1/admin/users' && init.method === 'POST') {
      if (mode === 'existing-auth') return reply({ message:'already registered' }, 422);
      created = { id: body.id, email: body.email, email_confirmed_at: new Date().toISOString() };
      if (mode === 'wrong-user') return reply({ ...created, id: 'pre-existing-user' });
      if (mode === 'lost-create') return reply({ message:'timeout' }, 504);
      return reply(created);
    }
    if (created && path === '/auth/v1/admin/users/' + created.id) return reply(created);
    if (path === '/rest/v1/studio_accounts') {
      if (init.method === 'POST') {
        inserted = body;
        if (mode === 'lost-insert' || mode === 'pending') throw new TypeError('simulated dropped response');
        if (mode === 'success' || mode === 'lost-create') return new Response(null, {status:201});
        return reply({ message:'conflict' }, 409);
      }
      if (url.searchParams.has('or')) return reply(mode === 'existing-admin' ? [{ artist_id:'yuqi' }] : []);
      if (mode === 'lost-insert') return reply([inserted]);
      if (mode === 'different-binding') return reply([{ ...inserted, artist_id:'other' }]);
      if (mode === 'check-failed') return reply({ message:'unavailable' }, 503);
      return reply([]);
    }
    throw new Error('Unexpected mocked route');
  };
  const client = createClient('https://unit-test.invalid', 'test-only', {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
    global: { fetch: mock }
  });
  return {
    calls,
    run: () => initializeCloudAdmin(client, async () => 'Only-for-fixtures'),
    deletes: () => calls.filter(c => c.method === 'DELETE')
  };
}

test('云端初始化仅接受指定项目地址和服务端密钥', () => {
  const env = { SUPABASE_URL:'https://dpnehieoqdnxeaqdmrqp.supabase.co', SUPABASE_SECRET_KEY:'test-only' };
  assert.throws(() => configuration({ ...env, SUPABASE_URL:env.SUPABASE_URL + '.example' }), /SUPABASE_URL/);
  for (const key of ['',undefined,'sb_publishable_fake']) {
    assert.throws(() => configuration({ ...env, SUPABASE_SECRET_KEY:key }), /settings\/api-keys/);
  }
  assert.equal(configuration(env).url, env.SUPABASE_URL);
});

test('只为与栖创建已确认的 admin 并绑定同一新用户，丢失响应后核实已提交结果', async () => {
  for (const mode of ['success','lost-create','lost-insert']) {
    const f = fixture(mode);
    await f.run();
    const posts = f.calls.filter(c => c.method === 'POST');
    assert.equal(posts.length, 2);
    assert.match(f.calls.find(c => c.query.has('or')).query.get('or'), /username\.eq\.admin/);
    const user = posts[0].body;
    assert.equal(user.email, 'admin@artists.ma-tattoo.com');
    assert.equal(user.email_confirm, true);
    assert.match(user.id, /^[\da-f-]{36}$/);
    assert.deepEqual(posts[1].body, { artist_id:'yuqi', user_id:user.id, username:'admin', role:'admin' });
    if (mode === 'lost-insert') assert.equal(f.calls.at(-1).query.get('user_id'), 'eq.' + user.id);
    assert.deepEqual(f.deletes(), []);
  }
});

test('档案停用、已存在管理员或 Auth 重名时不会接管任何账号', async () => {
  for (const mode of ['inactive','existing-admin','existing-auth','wrong-user']) {
    const f = fixture(mode);
    await assert.rejects(f.run());
    assert.ok(!f.calls.some(c => c.path.endsWith('/studio_accounts') && c.method !== 'GET'));
    assert.deepEqual(f.deletes(), []);
  }
});

test('仅在明确拒绝且复查无绑定时回滚本次创建的 Auth 用户', async () => {
  const f = fixture('rejected');
  await assert.rejects(f.run(), /已撤销/);
  const id = f.calls.find(c => c.method === 'POST').body.id;
  assert.equal(f.calls.at(-2).query.get('user_id'), 'eq.' + id);
  assert.deepEqual(f.deletes().map(c => c.path), ['/auth/v1/admin/users/' + id]);
  for (const mode of ['check-failed','different-binding','pending']) {
    const uncertain = fixture(mode);
    await assert.rejects(uncertain.run(), /无法确认/);
    assert.deepEqual(uncertain.deletes(), []);
  }
});
