'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { refreshStaticPreviews } = require('../../scripts/page-data.cjs');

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
// Match by ID so an earlier password never follows an artist's display order.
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
    delete work.theme;
  }
  for (const artist of data.artists) {
    // Keep legacy contact information out of both public and signed-in profiles.
    if (artist.email) (data.legacyEmails ??= {})[artist.id] = artist.email;
    delete artist.email;
    artist.username = data.passwords[artist.id] ? artist.id.toLowerCase().slice(0, 32) : '';
    if (artist.id === 'yuqi' && !data.passwords.yuqi) artist.role = 'artist';
  }
  data.version = 3;
}

// Fill in only the old placeholders. Subsequent studio edits, including
// clearing a date or a biography, take precedence after this one-time upgrade.
function migrateCatalog(data, initial) {
  const dates = new Map(initial.works.map(w => [w.id, w]));
  for (const work of data.works) {
    const source = dates.get(work.id);
    if (!work.date && source?.date && source.image === work.image) work.date = source.date;
  }
  for (const artist of data.artists) {
    const source = initial.artists.find(a => a.id === artist.id && a.name === artist.name);
    if (!artist.bio && source?.bio && ['yuqi','uu','muheng'].includes(artist.id)) artist.bio = source.bio;
  }
  data.version = 4;
}

// A new site build can change the preview URL without changing the original.
// Refresh only file references, never the artist's edits or replacement uploads.
function refreshStaticMedia(data, initial) {
  refreshStaticPreviews(data.works, initial.works);
  const yuqi = data.artists.find(a => a.id === 'yuqi');
  const portrait = initial.artists.find(a => a.id === 'yuqi')?.avatar;
  if (yuqi && !yuqi.avatar && portrait) yuqi.avatar = portrait;
}

// The CLI can initialize an account while the loopback server is running.
// Notice atomic renames on reads and serialize the short read/modify/write step.
function openStore(directory, seed) {
  const file = path.join(directory, 'studio.json');
  const lock = file + '.lock';
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let data, revision;
  function current() {
    const stat = fs.statSync(file, { throwIfNoEntry: false, bigint: true });
    const stamp = stat && [stat.ino, stat.mtimeNs, stat.size].join(':');
    if (data && revision === stamp) return data;
    if (!stat) {
      if (data) throw new Error('工作室数据文件已移走，请检查后重新启动。');
      const { artists, works } = seed();
      data = { version: 4, artists, works, passwords: {} };
      return data;
    }
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (![1, 2, 3, 4].includes(saved.version) || !saved.artists?.length || !saved.passwords || !Array.isArray(saved.works)) {
      throw new Error('本地工作室数据格式不正确，已停止加载。');
    }
    // The next successful edit persists the migration atomically with the edit.
    const initial = seed();
    if (saved.version < 3) migrateProfiles(saved, initial);
    if (saved.version < 4) migrateCatalog(saved, initial);
    refreshStaticMedia(saved, initial);
    revision = stamp;
    data = saved;
    return data;
  }
  current();
  return {
    get data() { return current(); },
    // Validate and commit synchronously after async hashing/image processing.
    // An error before rename leaves both the previous file and memory intact.
    update(apply) {
      const temp = path.join(directory, randomUUID() + '.tmp');
      try {
        fs.closeSync(fs.openSync(lock, 'wx', 0o600));
      } catch (error) {
        if (error.code === 'EEXIST') throw new InputError(409, '工作室数据正在保存，请稍后重试。');
        throw error;
      }
      try {
        const next = structuredClone(current());
        const result = apply(next);
        fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
        fs.renameSync(temp, file);
        // Force a refresh on the next read, even if this was the first write.
        revision = null;
        return result;
      } finally {
        fs.rmSync(lock, { force: true });
        fs.rmSync(temp, { force: true });
      }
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
  const profiles = artists.filter(a => a.active).map(({ username, email, role, active, ...profile }) => profile);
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
