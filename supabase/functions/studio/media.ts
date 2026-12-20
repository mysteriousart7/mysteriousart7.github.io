import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.99.0';
import { check, type Fields } from './model.ts';

const marker = 'storage:';
const storedPath = /^storage:([0-9a-f-]{36}\/(?:full|thumb|avatar)\.(?:jpg|webp))$/;
const pathOf = (value: unknown) => typeof value === 'string' && value.match(storedPath)?.[1] || '';
const mb = 1024 * 1024;

// Accept only the still, browser-reencoded JPEG/WebP forms used by the editor.
// Read the dimensions from the file rather than trusting form fields or file names.
async function dimensions(blob: Blob, maxSide: number) {
  check(blob.size > 0 && blob.size <= 20 * mb, 413, '文件为空或超过 20 MB。');
  const bytes = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  const view = new DataView(bytes.buffer);
  const tag = (i: number) => String.fromCharCode(...bytes.slice(i, i + 4));
  let width = 0, height = 0;
  if (blob.type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216) {
    for (let i = 2; i + 9 < bytes.length && bytes[i] === 255;) {
      const code = bytes[i + 1], size = view.getUint16(i + 2);
      if (size < 2 || code === 0xda || code === 0xe1) break;
      if ([0xc0, 0xc1, 0xc2].includes(code) && size >= 8) {
        height = view.getUint16(i + 5);
        width = view.getUint16(i + 7);
        break;
      }
      i += size + 2;
    }
  } else if (blob.type === 'image/webp' && bytes.length >= 30 && tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    if (tag(12) === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (tag(12) === 'VP8L' && bytes[20] === 47) {
      const packed = view.getUint32(21, true);
      width = (packed & 0x3fff) + 1;
      height = ((packed >>> 14) & 0x3fff) + 1;
    } else if (tag(12) === 'VP8X' && !(bytes[20] & 0x0e)) {
      width = 1 + bytes[24] + 256 * bytes[25] + 65536 * bytes[26];
      height = 1 + bytes[27] + 256 * bytes[28] + 65536 * bytes[29];
    }
  }
  check(width && height && Math.max(width, height) <= maxSide && width * height <= 60_000_000,
    400, '请上传尺寸合规且已移除拍摄信息的 JPEG 或 WebP 静态图片。');
  return { width, height };
}

export function media(client: SupabaseClient) {
  const bucket = client.storage.from('studio-media');

  async function remove(...values: unknown[]) {
    const paths = values.map(pathOf).filter(Boolean);
    if (!paths.length) return;
    try {
      const { error } = await bucket.remove(paths);
      if (error) console.warn('未能清理旧图片。');
    } catch { console.warn('未能清理旧图片。'); }
  }

  async function upload(folder: string, label: string, file: Blob) {
    const path = folder + '/' + label + (file.type === 'image/jpeg' ? '.jpg' : '.webp');
    const { error } = await bucket.upload(path, file, { contentType: file.type, upsert: false });
    check(!error, 502, '图片上传失败，请稍后重试。');
    return marker + path;
  }

  async function avatar(file: Blob) {
    await dimensions(file, 1000);
    return await upload(crypto.randomUUID(), 'avatar', file);
  }

  async function work(input: Fields) {
    const { file, thumb } = input;
    check(file instanceof Blob && thumb instanceof Blob, 400, '请同时提交作品原图和缩略图。');
    const size = await dimensions(file, 16383);
    check(size.width === Number(input.width) && size.height === Number(input.height), 400, '原图尺寸不匹配。');
    await dimensions(thumb, 640);
    const folder = crypto.randomUUID();
    const image = await upload(folder, 'full', file);
    try {
      return { ...size, image, thumb: await upload(folder, 'thumb', thumb), srcset: '' };
    } catch (error) {
      await remove(image);
      throw error;
    }
  }

  async function sign(rows: Fields[]) {
    const refs = rows.flatMap(row => ['avatar', 'image', 'thumb'].map(key => ({ row, key, path: pathOf(row[key]) })))
      .filter(ref => ref.path);
    const paths = [...new Set(refs.map(ref => ref.path))];
    if (!paths.length) return;
    const { data, error } = await bucket.createSignedUrls(paths, 3600);
    check(data && !error, 502, '图片链接生成失败，请稍后重试。');
    const urls = new Map(data.map(item => [item.path, item.signedUrl]));
    for (const { row, key, path } of refs) row[key] = urls.get(path) || '';
  }
  return { avatar, work, sign, remove };
}
