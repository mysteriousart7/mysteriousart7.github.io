'use strict';

const { randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { check, text, flag, artistFor } = require('./store.cjs');

const derive = promisify(scrypt);
const maxAge = 12 * 60 * 60;
const adminUsername = 'admin';

function usernameOf(value) {
  const username = text(value, 32).toLowerCase();
  check(/^[a-z0-9][a-z0-9._-]{1,31}$/.test(username) && !username.endsWith('.') && !username.includes('..'), 400,
    '用户名需为 2 至 32 位，以英文字母或数字开头，可包含点、下划线和短横线。');
  return username;
}

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  check(typeof password === 'string' && password.length >= 8 && password.length <= 128 && password.trim(),
    400, '密码需要 8 至 128 个字符。');
  const hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return { salt, hash: hash.toString('hex') };
}

async function verify(password, record) {
  // Unknown accounts still pay the same password-verification cost.
  const actual = await hashPassword(password, record?.salt);
  return !!record && timingSafeEqual(Buffer.from(actual.hash, 'hex'), Buffer.from(record.hash, 'hex'));
}

// Invoked only by the terminal command. Never let a visitor claim an unbound
// administrator, and never transfer a different artist's password to Yuqi.
async function initializeAdmin(store, password) {
  const existing = store.data.passwords.yuqi;
  if (existing) {
    check(store.data.artists.find(a => a.id === 'yuqi')?.role !== 'admin', 409, '与栖的管理员账号已经设置。');
    check(await verify(password, existing), 403, '与栖已有账号，请输入原密码。');
  }
  const record = existing || await hashPassword(password);
  return store.update(data => {
    const owner = data.artists.find(a => a.id === 'yuqi');
    check(owner, 409, '未找到与栖的预置档案，请先检查已有档案。');
    check(data.passwords.yuqi?.hash === existing?.hash && !(data.passwords.yuqi && owner.role === 'admin'),
      409, '管理员账号已经变更，请重试。');
    check(!data.artists.some(a => a.id !== 'yuqi' && a.username === adminUsername), 409, '管理员用户名已被占用。');
    data.passwords.yuqi = record;
    Object.assign(owner, { username: adminUsername, role: 'admin', active: true });
    for (const artist of data.artists) {
      if (artist !== owner && artist.role === 'admin') artist.role = 'artist';
    }
    return owner;
  });
}

function createAuth(store) {
  const sessions = new Map();
  const failures = new Map();
  const tokenOf = req => req.headers.cookie?.match(/(?:^|;\s*)ma_studio=([A-Za-z0-9_-]+)/)?.[1];
  function current(req) {
    const token = tokenOf(req);
    const session = sessions.get(token);
    if (!session || session.expiry <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return store.data.artists.find(a => a.id === session.id && a.active) || null;
  }
  function requireUser(req) {
    const user = current(req);
    check(user, 401, '请先登录工作室。');
    return user;
  }
  function revoke(id) {
    for (const [token, session] of sessions) {
      if (session.id === id || session.expiry <= Date.now()) sessions.delete(token);
    }
  }
  function logout(req, res) {
    sessions.delete(tokenOf(req));
    res.setHeader('Set-Cookie', 'ma_studio=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
    return { ok: true };
  }
  function start(req, res, user) {
    sessions.delete(tokenOf(req));
    const token = randomBytes(32).toString('base64url');
    sessions.set(token, { id: user.id, expiry: Date.now() + maxAge * 1000 });
    res.setHeader('Set-Cookie', 'ma_studio=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge);
    return { user };
  }

  async function login(req, res, input) {
    const username = usernameOf(input.username);
    for (const [key, record] of failures) if (record.until <= Date.now()) failures.delete(key);
    const tries = failures.get(username) || { count: 0, until: Date.now() + 5 * 60 * 1000 };
    check(tries.count < 8, 429, '尝试次数过多，请稍后再试。');
    tries.count++;
    failures.set(username, tries);
    const account = store.data.artists.find(a => a.username === username);
    const record = account && store.data.passwords[account.id];
    const valid = await verify(input.password, record);
    const user = store.data.artists.find(a => a.username === username);
    check(valid && user?.active && user.id === account.id && store.data.passwords[user.id]?.hash === record.hash,
      401, '用户名或密码错误，或账号已停用。');
    failures.delete(username);
    return start(req, res, user);
  }

  async function changePassword(req, res, input) {
    const user = requireUser(req);
    const old = store.data.passwords[user.id];
    check(await verify(input.currentPassword, old), 400, '当前密码不正确。');
    const hash = await hashPassword(input.password);
    requireUser(req);
    store.update(data => {
      check(data.passwords[user.id].hash === old.hash, 409, '密码已经变更，请重新登录。');
      data.passwords[user.id] = hash;
    });
    revoke(user.id);
    return start(req, res, store.data.artists.find(a => a.id === user.id));
  }

  async function addArtist(req, input) {
    check(requireUser(req).role === 'admin', 403, '仅管理员可创建账号。');
    check(!('role' in input), 403, '请先开通普通账号，再由店主设置管理员。');
    const username = usernameOf(input.username);
    const bind = input.artistId !== undefined;
    const name = bind ? '' : text(input.name, 50);
    check(bind || name, 400, '请填写纹身师姓名。');
    const hash = await hashPassword(input.password);
    return store.update(data => {
      const admin = requireUser(req);
      check(admin.role === 'admin', 403, '仅管理员可创建账号。');
      check(username !== adminUsername &&
        !data.artists.some(a => a.username === username || (a.id === username && a.id !== input.artistId)),
        409, '这个用户名已在使用或已预留。');
      let artist;
      if (bind) {
        artist = artistFor(data, admin, input.artistId);
        check(artist.id !== 'yuqi' && artist.role === 'artist' && artist.active && !artist.username && !data.passwords[artist.id],
          409, '只能为已启用且尚未绑定账号的纹身师开通登录。');
      } else {
        check(!data.artists.some(a => a.name.toLowerCase() === name.toLowerCase()),
          409, '该艺名已有档案，请在纹身师管理中查看或开通登录。');
        artist = {
          id: randomUUID(), role: 'artist', active: true, name, englishName: '', bio: '',
          city: '', specialty: '', instagram: '', xiaohongshu: '', available: true, avatar: ''
        };
        data.artists.push(artist);
      }
      artist.username = username;
      data.passwords[artist.id] = hash;
      return { artist };
    });
  }

  function setRole(req, id, { role }) {
    return store.update(data => {
      const owner = requireUser(req);
      check(owner.id === 'yuqi' && owner.username === adminUsername && owner.role === 'admin',
        403, '只有店主能设置管理员。');
      check(id !== owner.id, 403, '不能修改店主权限。');
      check(role === 'admin' || role === 'artist', 400, '请选择有效的账号权限。');
      const artist = artistFor(data, owner, id);
      check(artist.username && data.passwords[id], 409, '请先为这位纹身师开通登录。');
      check(artist.active || role === 'artist', 409, '请先启用这位纹身师的账号。');
      artist.role = role;
      return { ok: true };
    });
  }

  function editArtist(req, id, patch) {
    const result = store.update(data => {
      const user = requireUser(req);
      const artist = artistFor(data, user, id);
      for (const key of ['role', 'id', 'username', 'email', 'avatar']) {
        check(!(key in patch) || patch[key] === artist[key], 403, '不可修改账号身份或直接指定头像地址。');
      }
      const fields = { name: 50, englishName: 100, bio: 3000, city: 100, specialty: 300, instagram: 200, xiaohongshu: 200 };
      for (const [key, limit] of Object.entries(fields)) {
        if (key in patch) artist[key] = text(patch[key], limit);
      }
      check(artist.name, 400, '请填写纹身师姓名。');
      if ('available' in patch) artist.available = flag(patch.available);
      if ('active' in patch && flag(patch.active) !== artist.active) {
        check(user.role === 'admin' && user.id !== id && artist.id !== 'yuqi' && artist.role !== 'admin',
          403, '不能停用管理员，请先由店主撤销管理员权限。');
        artist.active = flag(patch.active);
      }
      return { artist };
    });
    if (!result.artist.active) revoke(id);
    return result;
  }

  return { current, requireUser, login, logout, changePassword, addArtist, editArtist, setRole };
}

module.exports = { createAuth, initializeAdmin, adminUsername };
