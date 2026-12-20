'use strict';

const { randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { check, text, flag, artistFor } = require('./store.cjs');

const derive = promisify(scrypt);
const maxAge = 12 * 60 * 60;

function emailOf(value) {
  const email = text(value, 254).toLowerCase();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 400, '请输入有效的邮箱地址。');
  return email;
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

  async function setup(req, res, input) {
    check(store.needsSetup, 409, '本机已设置管理员，请直接登录。');
    const email = emailOf(input.email);
    const hash = await hashPassword(input.password);
    const user = store.update(data => {
      check(store.needsSetup, 409, '管理员已创建，请直接登录。');
      const owner = data.artists[0];
      owner.email = email;
      data.passwords[owner.id] = hash;
      return owner;
    });
    return start(req, res, user);
  }

  async function login(req, res, input) {
    check(!store.needsSetup, 409, '请先设置管理员账号。');
    const email = emailOf(input.email);
    for (const [key, record] of failures) if (record.until <= Date.now()) failures.delete(key);
    const tries = failures.get(email) || { count: 0, until: Date.now() + 5 * 60 * 1000 };
    check(tries.count < 8, 429, '尝试次数过多，请稍后再试。');
    tries.count++;
    failures.set(email, tries);
    const account = store.data.artists.find(a => a.email === email);
    const record = account && store.data.passwords[account.id];
    const valid = await verify(input.password, record);
    const user = store.data.artists.find(a => a.email === email);
    check(valid && user?.active && store.data.passwords[user.id].hash === record.hash, 401, '邮箱或密码错误，或账号已停用。');
    failures.delete(email);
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
    const email = emailOf(input.email);
    const bind = input.artistId !== undefined;
    const name = bind ? '' : text(input.name, 50);
    check(bind || name, 400, '请填写纹身师姓名。');
    const hash = await hashPassword(input.password);
    const admin = requireUser(req);
    check(admin.role === 'admin', 403, '仅管理员可创建账号。');
    return store.update(data => {
      check(!data.artists.some(a => a.email === email), 409, '这个邮箱已在使用。');
      let artist;
      if (bind) {
        artist = artistFor(data, admin, input.artistId);
        check(artist.role === 'artist' && artist.active && !artist.email && !data.passwords[artist.id],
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
      artist.email = email;
      data.passwords[artist.id] = hash;
      return { artist };
    });
  }

  function editArtist(req, id, patch) {
    const user = requireUser(req);
    const result = store.update(data => {
      const artist = artistFor(data, user, id);
      for (const key of ['role', 'id', 'email', 'avatar']) {
        check(!(key in patch) || patch[key] === artist[key], 403, '不可修改账号身份或直接指定头像地址。');
      }
      const fields = { name: 50, englishName: 100, bio: 3000, city: 100, specialty: 300, instagram: 200, xiaohongshu: 200 };
      for (const [key, limit] of Object.entries(fields)) {
        if (key in patch) artist[key] = text(patch[key], limit);
      }
      check(artist.name, 400, '请填写纹身师姓名。');
      if ('available' in patch) artist.available = flag(patch.available);
      if ('active' in patch && flag(patch.active) !== artist.active) {
        check(user.role === 'admin' && user.id !== id, 403, '无权变更此账号的启用状态。');
        artist.active = flag(patch.active);
      }
      return { artist };
    });
    if (!result.artist.active) revoke(id);
    return result;
  }

  return { current, requireUser, setup, login, logout, changePassword, addArtist, editArtist };
}

module.exports = { createAuth };
