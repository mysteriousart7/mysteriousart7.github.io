'use strict';

const { randomUUID } = require('node:crypto');
const { check, text, flag, artistFor, canManage } = require('./store.cjs');

function editWork(data, user, id, fields) {
  const existing = id && data.works.find(w => w.id === id);
  if (id) check(existing, 404, '没有找到该作品。');
  const now = new Date().toISOString();
  const work = existing ? { ...existing } : {
    id: randomUUID(), artistId: fields.artistId || user.id, kind: 'photo', status: 'draft',
    title: '', description: '', placement: '', theme: '', style: '', color: '', size: '', date: '',
    featured: false, consent: false, createdAt: now
  };
  check(canManage(user, work.artistId) && (!fields.artistId || fields.artistId === work.artistId),
    403, '无权更改作品归属或管理他人的作品。');
  artistFor(data, user, work.artistId);
  const limits = { title: 100, description: 500, kind: 20, status: 20, placement: 80, theme: 80,
    style: 160, color: 80, size: 80, date: 10 };
  for (const [key, limit] of Object.entries(limits)) {
    if (key in fields) work[key] = text(fields[key], limit);
  }
  for (const key of ['featured', 'consent']) if (key in fields) work[key] = flag(fields[key]);
  check(['draft', 'published', 'archived', 'trash'].includes(work.status), 400, '作品状态无效。');
  check(['photo', 'design'].includes(work.kind), 400, '请选择纹身实拍或上身设计稿。');
  if (work.date) {
    const date = new Date(work.date);
    check(/^\d{4}-\d{2}-\d{2}$/.test(work.date) && Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === work.date, 400, '完成日期无效。');
  }
  if (existing?.status === 'trash') check(['draft', 'trash'].includes(work.status), 400, '请先将作品恢复为草稿。');
  if (work.status === 'published') {
    check(work.title && work.description && work.placement && work.theme, 400, '发布前请填写名称、简介、部位和题材。');
    check(work.kind !== 'photo' || work.consent, 400, '请确认已经获得顾客的展示授权。');
  }
  work.updatedAt = now;
  return work;
}

function createWorks(store, auth, media) {
  // Save a new file under a fresh id. Only swap the old reference after the
  // upload and all thumbnails have succeeded, checking the session again.
  async function saveWork(req, id, fields, file) {
    check(id || file, 400, '请先选择作品图片。');
    const before = editWork(store.data, auth.requireUser(req), id, fields);
    const uploaded = file && await media.save(file);
    try {
      const result = store.update(data => {
        const work = editWork(data, auth.requireUser(req), id, fields);
        if (uploaded) {
          check(work.image === before.image, 409, '作品图片已变更，请刷新后重试。');
          Object.assign(work, uploaded);
        }
        if (id) data.works[data.works.findIndex(w => w.id === id)] = work;
        else data.works.unshift(work);
        return { work };
      });
      if (uploaded) await media.remove(before.image);
      return result;
    } catch (error) {
      if (uploaded) await media.remove(uploaded.image);
      throw error;
    }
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

module.exports = { createWorks };
