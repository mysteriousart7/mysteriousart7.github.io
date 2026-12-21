import { check, type Fields, type Work, workItems } from './model.ts';

type Slot = { keep: Fields } | { upload: Fields };

// The editor may refer to an existing file only by its position in the exact
// version it loaded. Object paths, filenames and signed URLs are never accepted.
export function mediaPlan(input: Fields, old: Work | null): Slot[] | null {
  const existing = old ? workItems(old.content, true) : [];
  const legacy = ['file', 'thumb', 'coverSmall', 'cover'].some(key => key in input);
  const indexed = Object.keys(input).filter(key => /^(?:file|thumb|width|height)\d+$/.test(key));
  if (!('mediaOrder' in input)) {
    check(!indexed.length, 400, '请确认上传文件的顺序。');
    if (!legacy) return null;
    // Older clients replace the first image only.
    return [{ upload: input }, ...existing.slice(1).map(keep => ({ keep }))];
  }
  check(!legacy && typeof input.mediaOrder === 'string' && input.mediaOrder.length <= 256, 400, '作品媒体格式有误。');
  check(!old || input.mediaVersion === String(old.version), 409, '作品已修改，请刷新后重试。');
  let order: unknown;
  try { order = JSON.parse(input.mediaOrder); } catch { order = null; }
  check(Array.isArray(order) && order.length >= 1 && order.length <= 9 && new Set(order).size === order.length,
    400, '每件作品需要 1 至 9 张图片或视频，不能重复选择同一项。');
  const count = order.filter(key => typeof key === 'string' && key.startsWith('new:')).length;
  check(indexed.every(key => /[a-z][0-8]$/.test(key) && Number(key.slice(-1)) < count), 400, '上传文件和顺序不一致。');
  return order.map(key => {
    check(typeof key === 'string' && /^(old|new):[0-8]$/.test(key), 400, '作品媒体顺序有误。');
    const index = Number(key.slice(4));
    if (key.startsWith('old:')) {
      check(existing[index], 400, '原作品里没有这张图片或视频。');
      return { keep: existing[index] };
    }
    const file = input['file' + index], thumb = input['thumb' + index];
    check(index < count && file instanceof Blob && thumb instanceof Blob, 400, '请提交每个文件和预览图。');
    return { upload: { file, thumb, width: input['width' + index], height: input['height' + index] } };
  });
}

export async function validateVideo(file: Blob) {
  check(file.size > 0 && file.size <= 20 * 1024 * 1024, 413, '视频为空或超过 20 MB。');
  const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  if (file.type === 'video/mp4') {
    check(/^ftyp(?:isom|iso[1-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(header.slice(4, 12)), 400, '无法读取 MP4 文件。');
  } else {
    check(file.type === 'video/webm' && header.startsWith('\x1a\x45\xdf\xa3') && header.includes('webm'),
      400, '请上传 MP4 或 WebM 视频。');
  }
}
