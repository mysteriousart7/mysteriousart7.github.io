import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.99.0';
import { check, type Artist, type Fields, type Work } from './model.ts';

const marker = 'storage:';
const storedPath = /^storage:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/(?:full|thumb|avatar|cover-small|cover)\.(?:jpg|webp))$/;
const pathOf = (value: unknown) => typeof value === 'string' && value.match(storedPath)?.[1] || '';
const mb = 1024 * 1024;
export type CoverRow = Omit<Work, 'version'> & { artist: Pick<Artist, 'id' | 'name' | 'active'> };

function published(row: CoverRow) {
  return row.status === 'published' && row.artist?.active && row.artist.id === row.artist_id;
}

function gallerySource(content: Fields) {
  const full = pathOf(content.image);
  const folder = full.match(/^([^/]+)\/full\./)?.[1];
  const thumb = pathOf(content.thumb);
  if (!folder || !thumb.startsWith(folder + '/thumb.')) return null;
  return { folder, full, thumb };
}

function avatarSource(value: unknown) {
  const path = pathOf(value);
  const folder = path.match(/^([^/]+)\/avatar\./)?.[1];
  return folder ? { folder, path } : null;
}

// Called only with the same public projections as /public. A Pages snapshot
// must not pin expiring Storage signatures or embed a private object reference.
export function galleryView(artists: Fields[], works: Fields[], baseUrl: string) {
  const base = baseUrl + '/functions/v1/studio/gallery/';
  const localPreview = /^\/assets\/previews\/[\w-]+\.webp$/;
  const profiles = artists.map(artist => {
    const source = avatarSource(artist.avatar);
    const local = typeof artist.avatar === 'string' && /^\/images\/[\w-]+\/[\w-]+\.(?:jpe?g|webp|png)$/i.test(artist.avatar);
    const avatar = source ? base + 'artist/' + artist.id + '/avatar?v=' + source.folder : local ? artist.avatar : '';
    return { ...artist, avatar };
  });
  const entries: Fields[] = [];
  for (const work of works) {
    const source = gallerySource(work);
    if (source) {
      const path = base + 'work/' + work.id;
      entries.push({ ...work, image: path + '/full?v=' + source.folder, thumb: path + '/thumb?v=' + source.folder, srcset: '' });
    } else if (typeof work.image === 'string' && /^\/images\/[\w-]+\/(?:photos|designs)\/[\w-]+\.(?:jpe?g|webp|png)$/i.test(work.image)
      && typeof work.thumb === 'string' && localPreview.test(work.thumb)) {
      const srcset = typeof work.srcset === 'string' ? work.srcset.split(',').map(part => part.trim())
        .filter(part => /^\/assets\/previews\/[\w-]+\.webp \d+w$/.test(part)).join(', ') : '';
      entries.push({ ...work, srcset });
    }
  }
  return { artists: profiles, works: entries };
}

// Neither the URL's version nor client-provided filenames select a storage object.
// Only a derivative in this published work's own original upload folder is eligible.
export function coverSource(row: CoverRow) {
  if (row.kind !== 'photo' || row.artist_id !== 'zhimo' || !published(row)) return null;
  const { image, cover, coverSmall, thumb } = row.content;
  if (typeof image === 'string' && /^\/images\/[\w-]+\/photos\/[\w-]+\.(?:jpe?g|webp|png)$/i.test(image)) {
    return { local: image };
  }
  const folder = pathOf(image).match(/^([^/]+)\/full\./)?.[1];
  if (!folder) return null;
  function derivative(value: unknown, label: string) {
    const path = pathOf(value);
    return path.startsWith(folder + '/' + label + '.') ? path : '';
  }
  const fallback = derivative(thumb, 'thumb');
  const large = derivative(cover, 'cover') || fallback;
  const small = derivative(coverSmall, 'cover-small') || fallback;
  if (!small && !large) return null;
  return { folder, large: large || small, small: small || large };
}

export function coverView(row: CoverRow, baseUrl: string) {
  const source = coverSource(row);
  if (!source) return null;
  const details = { id: row.id, title: row.content.title, artist: row.artist.name, description: row.content.description };
  if (source.local) return { ...details, image: source.local };
  const base = baseUrl + '/functions/v1/studio/covers/' + row.id;
  return { ...details, image: base + '/large?v=' + source.folder, small: base + '/small?v=' + source.folder };
}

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
    const { file, thumb, coverSmall, cover } = input;
    check(file instanceof Blob && thumb instanceof Blob, 400, '请同时提交作品原图和缩略图。');
    const size = await dimensions(file, 16383);
    check(size.width === Number(input.width) && size.height === Number(input.height), 400, '原图尺寸不匹配。');
    await dimensions(thumb, 640);
    if ('coverSmall' in input) {
      check(coverSmall instanceof Blob && coverSmall.size <= mb, 400, '小封面请提交不超过 1 MB 的图片。');
      await dimensions(coverSmall, 1440);
    }
    if ('cover' in input) {
      check(cover instanceof Blob && cover.size <= 2 * mb, 400, '大封面请提交不超过 2 MB 的图片。');
      await dimensions(cover, 2400);
    }
    const folder = crypto.randomUUID();
    // Explicitly clear both by default when an older editor replaces a photo.
    const uploaded: Fields = { ...size, srcset: '', coverSmall: '', cover: '' };
    try {
      uploaded.image = await upload(folder, 'full', file);
      uploaded.thumb = await upload(folder, 'thumb', thumb);
      if (coverSmall instanceof Blob) uploaded.coverSmall = await upload(folder, 'cover-small', coverSmall);
      if (cover instanceof Blob) uploaded.cover = await upload(folder, 'cover', cover);
      return uploaded;
    } catch (error) {
      await removeWork(uploaded);
      throw error;
    }
  }

  async function removeWork(content: Fields) {
    await remove(content.image, content.thumb, content.coverSmall, content.cover);
  }

  async function stream(path: string, headers: Headers) {
    const { data, error } = await bucket.download(path).asStream();
    check(data && !error, 404, '未找到图片。');
    const responseHeaders = new Headers(headers);
    responseHeaders.set('content-type', path.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
    responseHeaders.set('cache-control', 'public, max-age=300');
    responseHeaders.set('x-content-type-options', 'nosniff');
    return new Response(data, { headers: responseHeaders });
  }

  async function streamCover(row: CoverRow | undefined, size: 'small' | 'large', headers: Headers) {
    const source = row && coverSource(row);
    const path = source?.[size];
    check(path, 404, '未找到封面。');
    return stream(path, headers);
  }

  async function streamWork(row: CoverRow | undefined, size: 'full' | 'thumb', version: string | null, headers: Headers) {
    const source = row && published(row) && gallerySource(row.content);
    check(source && source.folder === version, 404, '未找到作品。');
    return stream(source[size], headers);
  }

  async function streamAvatar(row: Pick<Artist, 'active' | 'profile'> | null, version: string | null, headers: Headers) {
    const source = row?.active && avatarSource(row.profile.avatar);
    check(source && source.folder === version, 404, '未找到头像。');
    return stream(source.path, headers);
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
  return { avatar, work, sign, remove, removeWork, streamCover, streamWork, streamAvatar };
}
