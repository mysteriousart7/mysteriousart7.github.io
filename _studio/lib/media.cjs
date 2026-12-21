'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const sharp = require('sharp');
const { InputError, check, canManage } = require('./store.cjs');
const { coverPhoto } = require('../../scripts/page-data.cjs');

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
      return {files:new Map([['full.webp',bytes]]), widths:[], width, height};
    }
    const full = meta.hasAlpha ? await source.webp({ lossless: true }).toBuffer() :
      await source.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
    const files = new Map([[meta.hasAlpha ? 'full.webp' : 'full.jpg', full]]);
    const widths = avatar ? [] : [...new Set([320, 480, 640].map(w => Math.min(w, width)))];
    for (const w of widths) {
      files.set(w + '.webp', await sharp(input, options).autoOrient().resize({ width: w }).webp({ quality: 76 }).toBuffer());
    }
    if (photo) {
      for (const [name, w, h, quality] of [['cover-small', 900, 1440, 80], ['cover', 1600, 2400, 83]]) {
        files.set(name + '.webp', await sharp(input, options).autoOrient().resize({
          width: w, height: h, fit: 'inside', withoutEnlargement: true
        }).webp({quality}).toBuffer());
      }
    }
    return { files, widths, width, height };
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(400, '图片无法读取，请确认文件完整或转换成 JPEG 后重试。');
  }
}

// The database is the access list. Knowing a media URL is never authorization.
function mayRead(data, user, url) {
  const owns = id => canManage(user, id);
  const visible = id => data.artists.some(a => a.id === id && a.active);
  if (data.artists.some(a => a.avatar === url && (a.active || owns(a.id)))) return true;
  return data.works.some(w =>
    (owns(w.artistId) || (w.status === 'published' && visible(w.artistId))) &&
    (w.image === url || w.thumb === url || w.srcset.split(',').some(v => v.trim().split(/\s/)[0] === url) ||
      (w.kind === 'photo' && [coverPhoto(w).image, coverPhoto(w).small].includes(url))));
}

function createMedia(directory) {
  const root = path.join(directory, 'media');
  let processing = 0;
  async function save(input, avatar = false, photo = false) {
    check(processing < 3, 429, '正在处理其他图片，请稍后重试。');
    processing++;
    try {
      const { files, widths, width, height } = await decode(input, directory, avatar, photo);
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
      return { image, width, height, thumb: prefix + widths[0] + '.webp',
        cover: photo ? prefix + 'cover.webp' : '', coverSmall: photo ? prefix + 'cover-small.webp' : '',
        srcset: widths.map(w => prefix + w + '.webp ' + w + 'w').join(', ') };
    } finally { processing--; }
  }

  async function remove(url) {
    // Replacing an upload must never alter any of the original site assets.
    const id = url?.match(/^\/media\/([a-f0-9-]{36})\/full\.(?:jpg|webp)$/)?.[1];
    if (id) await fs.rm(path.join(root, id), { recursive: true, force: true })
      .catch(() => console.warn('未能清理旧图片，请检查本地磁盘权限。'));
  }
  return { save, remove };
}

module.exports = { createMedia, mayRead, maxBytes };
