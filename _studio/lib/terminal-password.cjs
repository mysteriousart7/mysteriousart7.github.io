'use strict';

const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');

class SetupError extends Error {}

function requireTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length > 2) {
    throw new SetupError('请在交互式终端中直接运行此命令，不要在命令行传入密码。');
  }
}

async function promptPassword(message, existing = false) {
  requireTerminal();
  const { stdin, stdout } = process;
  // Readline uses terminal raw mode. Discard its own rendering, including pasted text.
  const muted = new Writable({ write(chunk, encoding, done) { done(); } });
  const rl = createInterface({ input: stdin, output: muted, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  rl.on('SIGINT', () => cancel.abort());
  rl.on('close', () => cancel.abort());
  async function ask(prompt) {
    stdout.write(prompt);
    const value = await rl.question('', { signal: cancel.signal });
    stdout.write('\n');
    return value;
  }
  try {
    stdout.write(message + '\n');
    const password = await ask(existing ? '请输入与栖已有的密码（输入不显示） ' : '请输入新密码，8 至 128 位（输入不显示） ');
    if (!existing && password !== await ask('请再次输入新密码 ')) throw new SetupError('两次密码不一致，已取消。');
    return password;
  } finally {
    rl.close();
  }
}

module.exports = { SetupError, requireTerminal, promptPassword };
