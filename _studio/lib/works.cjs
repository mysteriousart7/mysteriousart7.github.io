'use strict';

const { randomUUID } = require('node:crypto');
const { check, text, artistFor, canManage } = require('./store.cjs');

function mediaVersion(work) {
  return String(work.mediaVersion || work.updatedAt || work.createdAt || work.id);
}

function itemsOf(work) {
  if (work.media?.length) return work.media;
  if (!work.image) return [];
  const { image, thumb, width, height, srcset = '', cover = '', coverSmall = '' } = work;
  return [{ type: 'image', image, thumb, width, height, srcset, cover, coverSmall }];
}

// Clients can only retain an item by its position in this specific work.
// Never accept a URL or a reference to another work from the editor.
function mediaPlan(work, fields, files) {
  const previous = itemsOf(work);
  const conflict = '作品媒体已变更，请刷新后重试。';
  if (!('mediaOrder' in fields)) {
    if (!Object.keys(files).length) {
      check(previous.length, 400, '请选择图片或视频。');
      return null;
    }
    // Older single-image editors replace only the first item.
    check(files.file && Object.keys(files).length === 1, 400, '缺少作品媒体顺序。');
    return [{ file: files.file }, ...previous.slice(1)];
  }
  if (previous.length) check(fields.mediaVersion === work.mediaVersion, 409, conflict);
  let order;
  try { order = JSON.parse(text(fields.mediaOrder, 256)); }
  catch { order = null; }
  check(Array.isArray(order) && order.length >= 1 && order.length <= 9 && new Set(order).size === order.length,
    400, '一件作品需要 1 至 9 个不重复的媒体项。');
  const added = new Set();
  const plan = order.map(ref => {
    check(typeof ref === 'string' && /^(old|new):[0-8]$/.test(ref), 400, '作品媒体顺序无效。');
    const index = Number(ref.slice(4));
    if (ref.startsWith('old:')) {
      check(previous[index], 400, '没有找到原有媒体。');
      return previous[index];
    }
    const file = files['file' + index];
    check(file, 400, '未收到上传文件。');
    added.add(index);
    return { file, poster: files['thumb' + index] };
  });
  const expectedFiles = Object.keys(files).every(key => /^(file|thumb)[0-8]$/.test(key) && added.has(Number(key.at(-1))));
  check(expectedFiles && [...added].every(i => i < added.size), 400, '上传文件与媒体顺序不符。');
  return plan;
}

function editWork(data, user, id, fields) {
  const existing = id && data.works.find(w => w.id === id);
  if (id) check(existing, 404, '没有找到该作品。');
  const clock = new Date();
  const now = clock.toISOString();
  const today = [clock.getFullYear(), String(clock.getMonth() + 1).padStart(2, '0'),
    String(clock.getDate()).padStart(2, '0')].join('-');
  const work = existing ? { ...existing } : {
    id: randomUUID(), artistId: fields.artistId || user.id, kind: 'photo', status: 'draft',
    title: '', description: '', placement: '', style: '', color: '', size: '', date: today, createdAt: now
  };
  if (existing) work.mediaVersion = mediaVersion(existing);
  check(canManage(user, work.artistId) && (!fields.artistId || fields.artistId === work.artistId),
    403, '无权更改作品归属或管理他人的作品。');
  artistFor(data, user, work.artistId);
  const limits = { title: 100, description: 500, kind: 20, status: 20, placement: 80,
    style: 160, color: 80, size: 80, date: 10 };
  for (const [key, limit] of Object.entries(limits)) {
    if (key in fields) work[key] = text(fields[key], limit);
  }
  check(['draft', 'published', 'archived', 'trash'].includes(work.status), 400, '作品状态无效。');
  check(['photo', 'design'].includes(work.kind), 400, '请选择纹身实拍或设计稿。');
  if (work.date) {
    const date = new Date(work.date);
    check(/^\d{4}-\d{2}-\d{2}$/.test(work.date) && Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === work.date, 400, '完成日期无效。');
  }
  if (existing?.status === 'trash') check(['draft', 'trash'].includes(work.status), 400, '请先将作品恢复为草稿。');
  if (work.status === 'published') {
    check(work.title && work.description && work.placement, 400, '发布前请填写名称、简介和部位。');
  }
  work.updatedAt = now;
  return work;
}

function createWorks(store, auth, media) {
  // Process sequentially to bound the number of decoded images in memory.
  // Commit the entire batch together, rechecking identity and media revision.
  async function saveWork(req, id, fields, files = {}) {
    const before = editWork(store.data, auth.requireUser(req), id, fields);
    const plan = mediaPlan(before, fields, files);
    const uploaded = [], items = [];
    let result;
    try {
      for (const item of plan || []) {
        if (!item.file) items.push(item);
        else {
          const asset = await media.saveItem(item.file, item.poster, before.kind === 'photo');
          uploaded.push(asset);
          items.push(asset);
        }
      }
      result = store.update(data => {
        const work = editWork(data, auth.requireUser(req), id, fields);
        if (plan) {
          check(work.mediaVersion === before.mediaVersion, 409, '作品媒体已变更，请刷新后重试。');
          Object.assign(work, items[0], { media: items, mediaVersion: randomUUID() });
        }
        if (id) data.works[data.works.findIndex(w => w.id === id)] = work;
        else data.works.unshift(work);
        return { work };
      });
    } catch (error) {
      for (const item of uploaded) await media.remove(item.image);
      throw error;
    }
    if (plan) {
      const retained = new Set(items.map(item => item.image));
      for (const item of itemsOf(before)) if (!retained.has(item.image)) await media.remove(item.image);
    }
    return result;
  }

  async function saveAvatar(req, id, bytes) {
    const before = artistFor(store.data, auth.requireUser(req), id).avatar;
    const { avatar } = await media.save(bytes, true);
    try {
      const result = store.update(data => {
        const artist = artistFor(data, auth.requireUser(req), id);
        check(artist.avatar === before, 409, '头像已变更，请刷新后重试。');
        artist.avatar = avatar;
        return { artist };
      });
      await media.remove(before);
      return result;
    } catch (error) {
      await media.remove(avatar);
      throw error;
    }
  }
  return { saveWork, saveAvatar };
}

module.exports = { createWorks, mediaVersion };
