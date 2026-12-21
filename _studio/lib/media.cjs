'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const sharp = require('sharp');
const { InputError, check, canManage } = require('./store.cjs');
const { preview } = require('../../scripts/preview.cjs');

const run = promisify(execFile);
const maxBytes = 20 * 1024 * 1024;
const maxPixels = 60_000_000;
const options = { limitInputPixels: maxPixels, failOn: 'error' };

function validateDimensions(width, height) {
  check(width > 0 && height > 0 && width * height <= maxPixels && Math.max(width, height) <= 16383,
    400, '图片尺寸过大或无效，请使用 6000 万像素以内的图片。');
}

async function convertHeic(input, directory) {
  check(process.platform === 'darwin', 400, '当前系统无法读取 HEIC，请先转换成 JPEG。');
  const temp = await fs.mkdtemp(path.join(directory, 'heic-'));
  const src = path.join(temp, 'source.heic');
  const dst = path.join(temp, 'converted.jpg');
  const limits = { timeout: 20000, maxBuffer: 65536, killSignal: 'SIGKILL' };
  try {
    await fs.writeFile(src, input, { mode: 0o600 });
    const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', src], limits);
    validateDimensions(Number(stdout.match(/pixelWidth:\s*(\d+)/)?.[1]), Number(stdout.match(/pixelHeight:\s*(\d+)/)?.[1]));
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '97', src, '--out', dst], limits);
    check((await fs.stat(dst)).size <= 80 * 1024 * 1024, 400, '转换后的文件过大。');
    return await fs.readFile(dst);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

async function decode(input, directory, avatar, photo) {
  check(input.length > 0, 400, '图片文件为空。');
  check(input.length <= maxBytes, 413, '单张图片不能超过 20 MB。');
  try {
    if (/^ftyp(heic|heix|hevc|hevx|heis|mif1|msf1)$/.test(input.toString('latin1', 4, 12))) {
      input = await convertHeic(input, directory);
    }
    const source = sharp(input, options);
    const meta = await source.metadata();
    check(['jpeg', 'png', 'webp'].includes(meta.format) || (meta.format === 'heif' && meta.compression === 'av1'),
      400, '仅支持 JPEG、PNG、WebP、AVIF 和 HEIC 照片。');
    check(!meta.pages || meta.pages === 1, 400, '请上传静态图片。');
    const { width, height } = meta.autoOrient;
    validateDimensions(width, height);
    // Re-encode without EXIF or GPS. Keep the artwork's pixel dimensions.
    source.autoOrient();
    if (avatar) {
      const bytes = await source.resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
        .webp({quality: 78}).toBuffer();
      return { files: new Map([['full.webp', bytes]]), width, height };
    }
    const full = meta.hasAlpha ? await source.webp({ lossless: true }).toBuffer() :
      await source.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
    const files = new Map([[meta.hasAlpha ? 'full.webp' : 'full.jpg', full]]);
    files.set('thumb.webp', await preview(input, photo));
    return { files, width, height };
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(400, '图片无法读取，请确认文件完整或转换成 JPEG 后重试。');
  }
}

async function decodeVideo(input, { type, poster }) {
  const mp4 = type === 'video/mp4' && input.length >= 16 && input.toString('latin1', 4, 8) === 'ftyp' &&
    /^(isom|iso[1-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(input.toString('latin1', 8, 12));
  const webm = type === 'video/webm' && input.length >= 12 && input.readUInt32BE() === 0x1a45dfa3 &&
    input.subarray(4, 4096).includes('webm');
  check(mp4 || webm, 400, '视频格式无效，请上传 MP4 或 WebM。');
  check(poster && ['image/jpeg', 'image/webp'].includes(poster.type) && poster.size && poster.size <= 1024 * 1024,
    400, '请提供不超过 1 MB 的视频封面。');
  try {
    const source = sharp(Buffer.from(await poster.arrayBuffer()), { ...options, limitInputPixels: 640 * 640 });
    const meta = await source.metadata();
    const { width, height } = meta.autoOrient;
    check('image/' + meta.format === poster.type && (!meta.pages || meta.pages === 1) &&
      width > 0 && height > 0 && Math.max(width, height) <= 640, 400, '视频封面应为最长边不超过 640 像素的静态图片。');
    const thumb = await source.autoOrient().webp({quality: 82}).toBuffer();
    const files = new Map([[mp4 ? 'full.mp4' : 'full.webm', input], ['thumb.webp', thumb]]);
    return { files, width, height };
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(400, '无法读取视频封面。');
  }
}

// The database is the access list. Knowing a media URL is never authorization.
function mayRead(data, user, url) {
  const owns = id => canManage(user, id);
  const visible = id => data.artists.some(a => a.id === id && a.active);
  const matches = item => item.image === url || item.thumb === url || item.cover === url || item.coverSmall === url ||
    item.srcset?.split(',').some(v => v.trim().split(/\s/)[0] === url);
  if (data.artists.some(a => a.avatar === url && (a.active || owns(a.id)))) return true;
  return data.works.some(w =>
    (owns(w.artistId) || (w.status === 'published' && visible(w.artistId))) &&
    (matches(w) || w.media?.some(matches)));
}

function createMedia(directory) {
  const root = path.join(directory, 'media');
  let processing = 0;
  async function saveItem(file, poster, photo) {
    check(file.size && file.size <= maxBytes, 413, '文件不能为空或超过 20 MB。');
    const video = file.type.startsWith('video/');
    check(video || !poster, 400, '照片无需单独提交视频封面。');
    const input = Buffer.from(await file.arrayBuffer());
    const saved = await save(input, false, photo, video ? { type: file.type, poster } : null);
    return { ...saved, type: video ? 'video' : 'image' };
  }
  async function save(input, avatar = false, photo = false, video) {
    check(processing < 3, 429, '正在处理其他图片，请稍后重试。');
    processing++;
    try {
      const { files, width, height } = video ? await decodeVideo(input, video) : await decode(input, directory, avatar, photo);
      const id = randomUUID();
      const folder = path.join(root, id);
      await fs.mkdir(folder, { mode: 0o700, recursive: true });
      try {
        for (const [file, bytes] of files) {
          await fs.writeFile(path.join(folder, file), bytes, { mode: 0o600 });
        }
      } catch (error) {
        await fs.rm(folder, { recursive: true, force: true });
        throw error;
      }
      const prefix = '/media/' + id + '/';
      const image = prefix + files.keys().next().value;
      if (avatar) return { avatar: image };
      const thumb = prefix + 'thumb.webp';
      return { image, width, height, thumb, cover: photo ? thumb : '', coverSmall: photo ? thumb : '', srcset: '' };
    } finally { processing--; }
  }

  async function remove(url) {
    // Replacing an upload must never alter any of the original site assets.
    const id = url?.match(/^\/media\/([a-f0-9-]{36})\/full\.(?:jpg|webp|mp4|webm)$/)?.[1];
    if (id) await fs.rm(path.join(root, id), { recursive: true, force: true })
      .catch(() => console.warn('未能清理旧图片，请检查本地磁盘权限。'));
  }
  return { save, saveItem, remove };
}

module.exports = { createMedia, mayRead, maxBytes };
