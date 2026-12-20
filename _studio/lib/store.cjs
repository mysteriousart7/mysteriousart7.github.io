'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

class InputError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function check(condition, status, message) {
  if (!condition) throw new InputError(status, message);
}

// Keep existing profiles, including inactive accounts and artist-edited content.
// Only the paths of the original flat image collection need to move.
function migrateProfiles(data, { artists, works }) {
  for (const artist of artists) {
    const saved = data.artists.find(a => a.id === artist.id);
    if (saved) {
      if (saved.avatar === '/images/768.jpg') saved.avatar = artist.avatar;
    } else if (!data.artists.some(a => a.name.toLowerCase() === artist.name.toLowerCase())) {
      data.artists.push(artist);
    }
  }
  const paths = new Map(works.map(work => [work.id, work.image]));
  for (const work of data.works) {
    if (paths.has(work.id) && /^\/images\/[^/]+\.jpeg$/i.test(work.image)) {
      work.image = paths.get(work.id);
    }
  }
  data.version = 2;
}

// A single, loopback-only process owns this file. Never store uploaded bytes or
// password hashes on the public profile returned to the browser.
function openStore(directory, seed) {
  const file = path.join(directory, 'studio.json');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let data;
  if (fs.existsSync(file)) {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (![1, 2].includes(data.version) || !data.artists?.length || !data.passwords || !Array.isArray(data.works)) {
      throw new Error('本地工作室数据格式不正确，已停止加载。');
    }
    // The next successful edit persists the migration atomically with the edit.
    if (data.version === 1) migrateProfiles(data, seed());
  } else {
    const { artists, works } = seed();
    data = { version: 2, artists, works, passwords: {} };
  }

  return {
    get data() { return data; },
    get needsSetup() { return !data.passwords[data.artists[0].id]; },
    // Validate and commit synchronously after async hashing/image processing.
    // An error before rename leaves both the previous file and memory intact.
    update(apply) {
      const next = structuredClone(data);
      const result = apply(next);
      const temp = path.join(directory, randomUUID() + '.tmp');
      try {
        fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
        fs.renameSync(temp, file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
      data = next;
      return result;
    }
  };
}

function canManage(user, id) {
  return user?.active && (user.role === 'admin' || user.id === id);
}

function artistFor(data, user, id) {
  const artist = data.artists.find(a => a.id === id);
  check(artist, 404, '没有找到该纹身师。');
  check(canManage(user, id), 403, '无权管理这位纹身师的资料。');
  return artist;
}

function publicData({ artists, works }) {
  const profiles = artists.filter(a => a.active).map(({ email, role, active, ...profile }) => profile);
  const ids = new Set(profiles.map(a => a.id));
  const published = works.filter(w => w.status === 'published' && ids.has(w.artistId));
  return { artists: profiles, works: published };
}

function text(value, maxLength) {
  check(typeof value === 'string' && value.trim().length <= maxLength, 400, '字段格式有误或文字超出长度限制。');
  return value.trim();
}

function flag(value) {
  check([true, false, 'true', 'false'].includes(value), 400, '选项格式错误。');
  return value === true || value === 'true';
}

module.exports = { InputError, check, openStore, canManage, artistFor, publicData, text, flag };
