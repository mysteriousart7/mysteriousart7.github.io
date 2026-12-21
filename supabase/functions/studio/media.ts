import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.99.0';
import { check, type Artist, type Fields, type Work, workItems } from './model.ts';
import { mediaPlan, validateVideo } from './media-plan.ts';

const marker = 'storage:';
const storedPath = /^storage:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/(?:(?:full|thumb|avatar|cover-small|cover)\.(?:jpg|webp)|full\.(?:mp4|webm)))$/;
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
  function publicItem(item: Fields, id: unknown): Fields | null {
    const source = gallerySource(item);
    const { width, height } = item;
    if (source) {
      const path = base + 'work/' + id;
      const type = /\.(mp4|webm)$/.test(source.full) ? 'video' : 'image';
      return { type, width, height, image: path + '/full?v=' + source.folder, thumb: path + '/thumb?v=' + source.folder, srcset: '' };
    }
    if (typeof item.image === 'string' && /^\/images\/[\w-]+\/(?:photos|designs)\/[\w-]+\.(?:jpe?g|webp|png)$/i.test(item.image)
      && typeof item.thumb === 'string' && localPreview.test(item.thumb)) {
      const srcset = typeof item.srcset === 'string' ? item.srcset.split(',').map(part => part.trim())
        .filter(part => /^\/assets\/previews\/[\w-]+\.webp \d+w$/.test(part)).join(', ') : '';
      return { type: 'image', image: item.image, thumb: item.thumb, width, height, srcset };
    }
    return null;
  }
  const entries: Fields[] = [];
  for (const work of works) {
    const { media, ...fields } = work;
    const items = workItems(work).map(item => publicItem(item, work.id));
    if (!items.length || items.some(item => !item)) continue;
    entries.push({ ...fields, ...items[0], ...(Array.isArray(media) ? { media: items } : {}) });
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

export function media(client: SupabaseClient, fetchFile: (url: string, init: RequestInit) => Promise<Response> = fetch) {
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
    const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
    const path = folder + '/' + label + '.' + ext;
    const { error } = await bucket.upload(path, file, { contentType: file.type, upsert: false });
    check(!error, 502, '文件上传失败，请稍后重试。');
    return marker + path;
  }

  async function avatar(file: Blob) {
    await dimensions(file, 1000);
    return await upload(crypto.randomUUID(), 'avatar', file);
  }

  async function work(input: Fields) {
    const { file, thumb, coverSmall, cover } = input;
    check(file instanceof Blob && thumb instanceof Blob, 400, '请同时提交作品文件和预览图。');
    check(thumb.size <= mb, 413, '预览图不能超过 1 MB。');
    const posterSize = await dimensions(thumb, 640);
    const video = file.type.startsWith('video/');
    const size = video ? posterSize : await dimensions(file, 16383);
    if (video) await validateVideo(file);
    else check(size.width === Number(input.width) && size.height === Number(input.height), 400, '原图尺寸不匹配。');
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
    const uploaded: Fields = { ...size, type: video ? 'video' : 'image', srcset: '', coverSmall: '', cover: '' };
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

  async function prepareWork(input: Fields, old: Work | null) {
    const plan = mediaPlan(input, old);
    if (!plan) return null;
    const added: Fields[] = [], items: Fields[] = [];
    const rollback = () => Promise.all(added.map(removeWork));
    try {
      for (const slot of plan) {
        if ('keep' in slot) items.push(slot.keep);
        else {
          const item = await work(slot.upload);
          added.push(item);
          items.push(item);
        }
      }
    } catch (error) {
      await rollback();
      throw error;
    }
    const previous = old ? workItems(old.content, true) : [];
    const removed = previous.filter(item => !items.some(kept => item.image === kept.image));
    return {
      patch: { ...items[0], media: items },
      rollback,
      cleanup: () => Promise.all(removed.map(removeWork)),
    };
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

  // Forward just one byte range to Storage for mobile playback and seeking.
  // Neither the signed URL nor upstream credentials or redirects reach the visitor.
  async function streamFile(path: string, headers: Headers, range: string | null, head: boolean) {
    check(!range || /^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/.test(range), 416, '文件请求范围无效。');
    const { data, error } = await bucket.createSignedUrl(path, 60);
    check(!error && data?.signedUrl, 404, '未找到作品文件。');
    const upstream = await fetchFile(data.signedUrl, {
      method: head ? 'HEAD' : 'GET', redirect: 'error', headers: range && !head ? { Range: range } : {},
    });
    const responseHeaders = new Headers(headers);
    const type = path.endsWith('.mp4') ? 'video/mp4' : path.endsWith('.webm') ? 'video/webm'
      : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    responseHeaders.set('content-type', type);
    responseHeaders.set('cache-control', 'no-store');
    responseHeaders.set('x-content-type-options', 'nosniff');
    responseHeaders.set('accept-ranges', 'bytes');
    for (const name of ['content-length', 'content-range']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    if (upstream.status !== 200 && upstream.status !== 206) {
      await upstream.body?.cancel();
      check(upstream.status === 416, 404, '未找到作品文件。');
      responseHeaders.delete('content-length');
      return new Response(null, { status: 416, headers: responseHeaders });
    }
    return new Response(head ? null : upstream.body, { status: upstream.status, headers: responseHeaders });
  }

  async function streamWork(row: CoverRow | undefined, size: 'full' | 'thumb', version: string | null, headers: Headers,
    range: string | null = null, head = false) {
    check(row && published(row) && version, 404, '未找到作品。');
    const source = workItems(row.content).map(gallerySource).find(item => item?.folder === version);
    check(source, 404, '未找到作品。');
    const path = source[size];
    if (range || /\.(mp4|webm)$/.test(path)) return streamFile(path, headers, range, head);
    const response = await stream(path, headers);
    if (!head) return response;
    await response.body?.cancel();
    return new Response(null, { headers: response.headers });
  }

  async function streamAvatar(row: Pick<Artist, 'active' | 'profile'> | null, version: string | null, headers: Headers) {
    const source = row?.active && avatarSource(row.profile.avatar);
    check(source && source.folder === version, 404, '未找到头像。');
    return stream(source.path, headers);
  }

  async function sign(rows: Fields[]) {
    const targets = rows.flatMap(row => Array.isArray(row.media) ? [row, ...row.media as Fields[]] : [row]);
    const refs = targets.flatMap(row => ['avatar', 'image', 'thumb'].map(key => ({ row, key, path: pathOf(row[key]) })))
      .filter(ref => ref.path);
    const paths = [...new Set(refs.map(ref => ref.path))];
    if (!paths.length) return;
    const { data, error } = await bucket.createSignedUrls(paths, 3600);
    check(data && !error, 502, '图片链接生成失败，请稍后重试。');
    const urls = new Map(data.map(item => [item.path, item.signedUrl]));
    for (const { row, key, path } of refs) row[key] = urls.get(path) || '';
  }
  return { avatar, work, prepareWork, sign, remove, removeWork, streamCover, streamWork, streamAvatar };
}
