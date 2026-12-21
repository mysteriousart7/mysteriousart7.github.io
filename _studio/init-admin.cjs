'use strict';

const { join } = require('node:path');
const { requireTerminal, promptPassword } = require('./lib/terminal-password.cjs');
const { openStore } = require('./lib/store.cjs');
const { initializeAdmin, adminUsername } = require('./lib/auth.cjs');
const { seed } = require('./public.cjs');

async function main() {
  requireTerminal();
  const store = openStore(process.env.STUDIO_DATA_DIR || join(__dirname, '..', '.studio-data'), seed);
  const existing = store.data.passwords.yuqi;
  if (existing && store.data.artists.some(a => a.id === 'yuqi' && a.role === 'admin')) {
    throw new Error('与栖的管理员账号已设置。请登录工作台修改密码。');
  }

  const password = await promptPassword(`设置本机管理员「与栖」(${adminUsername})。完成后其他账号改为普通纹身师，原密码保持不变。`, existing);
  await initializeAdmin(store, password);
  process.stdout.write(`管理员已设置。请使用用户名 ${adminUsername} 和刚才输入的密码登录。\n`);
}

main().catch(error => {
  console.error(error.name === 'AbortError' ? '\n已取消。' : error.message);
  process.exitCode = 1;
});
