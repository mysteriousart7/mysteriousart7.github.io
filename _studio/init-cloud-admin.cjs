'use strict';

const { randomUUID } = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { SetupError, requireTerminal, promptPassword } = require('./lib/terminal-password.cjs');

const project = 'https://dpnehieoqdnxeaqdmrqp.supabase.co';
const keys = 'https://supabase.com/dashboard/project/dpnehieoqdnxeaqdmrqp/settings/api-keys';
const email = 'admin@artists.ma-tattoo.com';
const uncertain = '无法确认云端账号状态。为保护已有账号，已停止操作。请先在 Supabase 检查 Authentication 用户和 studio_accounts 绑定。';

function configuration(env) {
  if (env.SUPABASE_URL !== project) throw new SetupError('请将 .env.local 中的 SUPABASE_URL 设为 ' + project);
  const key = env.SUPABASE_SECRET_KEY?.trim();
  if (!key || key.startsWith('sb_publishable_')) {
    throw new SetupError('请从 ' + keys + ' 取得 Secret key，填写到 .env.local 的 SUPABASE_SECRET_KEY。不要发到聊天中。');
  }
  return { url: project, key };
}

async function initializeCloudAdmin(client, ask = promptPassword) {
  const profile = await client.from('studio_artists').select('id,active').eq('id', 'yuqi').maybeSingle();
  if (profile.error) throw new SetupError('无法读取纹身师档案，请检查云端数据库是否已部署和 Secret key 是否正确。');
  if (profile.data?.id !== 'yuqi' || !profile.data.active) throw new SetupError('未找到启用的与栖档案，请先检查 studio_artists。');
  const existing = await client.from('studio_accounts').select('artist_id')
    .or('role.eq.admin,artist_id.eq.yuqi,username.eq.admin,username.eq.yuqi').limit(1);
  if (existing.error || !Array.isArray(existing.data)) throw new SetupError('无法检查已有工作台账号，请检查数据库设置。');
  if (existing.data.length) throw new SetupError('管理员或与栖账号已存在，未更改账号或密码。');

  const password = await ask('将为「与栖」创建云端管理员 admin。密码仅用于云端工作台。');
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !password.trim()) {
    throw new SetupError('密码需要 8 至 128 个字符。');
  }
  // Only this run's fresh UUID may receive the role or be removed on rollback.
  // Never look up or claim an existing identity by email.
  const id = randomUUID();
  const created = await client.auth.admin.createUser({ id, email, password, email_confirm: true });
  if (created.error?.status >= 400 && created.error.status < 500) {
    throw new SetupError('创建被拒绝，请检查密钥、密码要求或是否已存在同名账号。不会接管已有账号。');
  }
  const result = created.error ? await client.auth.admin.getUserById(id) : created;
  const user = result.data?.user;
  if (result.error || user?.id !== id || user.email !== email || !user.email_confirmed_at) throw new SetupError(uncertain);

  const account = { artist_id: 'yuqi', user_id: id, username: 'admin', role: 'admin' };
  const inserted = await client.from('studio_accounts').insert(account);
  if (!inserted.error && inserted.status === 201) return;

  // A lost response can mask a committed insert. Confirm by the new user ID
  // before considering cleanup, and leave all ambiguous outcomes untouched.
  const binding = await client.from('studio_accounts').select('artist_id,user_id,username,role')
    .eq('user_id', id).maybeSingle();
  if (binding.error || binding.status !== 200) throw new SetupError(uncertain);
  if (binding.data && Object.entries(account).every(([key, value]) => binding.data[key] === value)) return;
  if (binding.data !== null || ![400, 401, 403, 404, 409, 422].includes(inserted.status)) throw new SetupError(uncertain);
  const removed = await client.auth.admin.deleteUser(id);
  if (removed.error) throw new SetupError(uncertain);
  throw new SetupError('管理员绑定被拒绝，已撤销本次新建的登录账号。请检查数据库约束和权限。');
}

async function main() {
  const { url, key } = configuration(process.env);
  requireTerminal();
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  await initializeCloudAdmin(client);
  process.stdout.write('与栖的云端管理员账号已创建。请使用用户名 admin 和刚才输入的密码登录。\n');
}

if (require.main === module) main().catch(error => {
  // Do not print raw HTTP or SDK errors, which can include private details.
  if (error.name === 'AbortError') console.error('\n已取消。');
  else console.error(error instanceof SetupError ? error.message : uncertain);
  process.exitCode = 1;
});

module.exports = { configuration, initializeCloudAdmin };
