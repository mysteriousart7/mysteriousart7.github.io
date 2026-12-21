import { createClient } from '@supabase/supabase-js';
import { portraitForSite, refreshStaticPreviews } from '../../scripts/page-data.cjs';

const url = __SUPABASE_URL__;
const key = __SUPABASE_PUBLISHABLE_KEY__;
const { auth } = createClient(url, key, {
  auth: { detectSessionInUrl: false, storage: sessionStorage, storageKey: 'ma-studio-session' }
});

const MiB = 1024 * 1024;

// Re-encode to strip GPS/EXIF. Do not send an unprocessed source file on failure.
async function encode(image, maxWidth, maxHeight, quality, webp = false) {
  const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw Error('图片过大，请缩小后重试。');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const compress = type => new Promise(resolve => canvas.toBlob(resolve, type, quality));
  try {
    // Some browsers silently encode PNG when WebP is unavailable.
    let blob = webp && await compress('image/webp').catch(() => null);
    if (!blob?.size || blob.type !== 'image/webp') blob = await compress('image/jpeg');
    if (!blob?.size || !['image/jpeg','image/webp'].includes(blob.type) || blob.size > 20 * MiB) {
      throw Error('处理后的图片过大，请缩小后重新上传。');
    }
    return blob;
  } finally { canvas.width = canvas.height = 0; }
}

async function addPreview(form, image, suffix) {
  // Photos share one preview between the gallery and the home page.
  // Reduce only the preview if a detailed image exceeds its byte budget.
  const design = form.get('kind') === 'design';
  // The hosted upload API accepts a thumbnail up to 640px on either side.
  for (const factor of [1, .8, .6, .4]) {
    const blob = await encode(image, 640 * factor, 640 * factor, design ? .76 : .79, true);
    if (blob.size <= MiB) {
      form.set('thumb' + suffix, blob, blob.type === 'image/webp' ? 'thumb.webp' : 'thumb.jpg');
      return;
    }
  }
  throw Error('无法生成 1 MB 以内的预览图，请缩小图片后重试。');
}

async function prepareImage(source, form, suffix) {
  if (!source.size || source.size > 20 * MiB) throw Error('图片不能为空或超过 20 MB。');
  let image;
  try { image = await createImageBitmap(source, {imageOrientation:'from-image'}); }
  catch { throw Error('浏览器无法读取这张图片，请转成 JPG 或 PNG 后上传。'); }
  try {
    if (image.width * image.height > 60_000_000 || Math.max(image.width, image.height) > 16383) {
      throw Error('图片尺寸过大，请缩小到 6000 万像素以内，最长边不超过 16383 像素。');
    }
    if (!form) return await encode(image, 800, 800, .78, true);
    form.set('width' + suffix, String(image.width));
    form.set('height' + suffix, String(image.height));
    form.set('file' + suffix, await encode(image, 16383, 16383, .94), 'full.jpg');
    await addPreview(form, image, suffix);
  } finally { image.close(); }
}

async function prepareMedia(data) {
  if (data instanceof Blob) return prepareImage(data);
  const form = new FormData();
  const uploads = [];
  for (const [key, value] of data) {
    if (typeof value === 'string') form.set(key, value);
    else if (/^file[0-8]?$/.test(key)) uploads.push([key.slice(4), value]);
  }
  if (!uploads.length) return Object.fromEntries(form);
  // Process one full-size bitmap at a time, especially on mobile devices.
  for (const [suffix, source] of uploads) {
    if (source.type === 'video/mp4' || source.type === 'video/webm') {
      const poster = data.get('thumb' + suffix);
      if (!source.size || source.size > 20 * MiB) throw Error('视频不能为空或超过 20 MB。');
      if (!(poster instanceof Blob) || !poster.size || poster.size > MiB || !['image/webp','image/jpeg'].includes(poster.type)) {
        throw Error('未能生成视频封面，请重新选择视频。');
      }
      form.set('file' + suffix, source, source.type === 'video/mp4' ? 'full.mp4' : 'full.webm');
      form.set('thumb' + suffix, poster, poster.type === 'image/jpeg' ? 'thumb.jpg' : 'thumb.webp');
    } else await prepareImage(source, form, suffix);
    // Reserve room for multipart headers without buffering another copy.
    let bytes = 0;
    for (const value of form.values()) bytes += typeof value === 'string' ? new Blob([value]).size : value.size;
    if (bytes > 22 * MiB) throw Error('处理后的文件和预览图合计过大，请压缩或分次添加，每次最多 22 MB。');
  }
  return form;
}

async function request(endpoint, method, data, token) {
  const headers = { apikey: key };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (data instanceof FormData || data instanceof Blob) data = await prepareMedia(data);
  let body = data;
  if (data && !(data instanceof FormData || data instanceof Blob)) {
    body = JSON.stringify(data);
    headers['Content-Type'] = 'application/json';
  }
  let response;
  try {
    response = await fetch(url + '/functions/v1/studio/' + endpoint,
      { method, headers, body, credentials:'omit', cache:'no-store' });
  } catch { throw Error('无法连接工作台，请检查网络后重试。'); }
  const result = await response.json().catch(() => null);
  if (response.status === 401 && token) {
    await auth.signOut({scope:'local'});
    location.reload();
  }
  if (!response.ok || !result) throw Error(result?.error || '请求未完成，请稍后重试。');
  if (typeof __STATIC_PREVIEWS__ !== 'undefined') {
    const works = result.works || (result.work ? [result.work] : []);
    refreshStaticPreviews(works, __STATIC_PREVIEWS__);
    for (const artist of [...(result.artists || []), result.user, result.artist]) {
      if (artist?.avatar) artist.avatar = portraitForSite(artist);
    }
  }
  return result;
}

export async function cloudApi(endpoint, method, data) {
  const { data: { session } } = await auth.getSession();
  if (endpoint === 'session') {
    // Only the verified /studio response grants access to the actual workspace.
    if (session) return { user: true };
    const catalog = await request('public', 'GET');
    const names = new Map(catalog.artists.map(a => [a.id, a.name]));
    const covers = catalog.works.filter(w => w.kind === 'photo').slice(0, 4)
      .map(w => ({image:w.thumb || w.image, title:w.title, author:names.get(w.artistId)}));
    return {user:null, covers};
  }
  if (endpoint === 'logout') {
    const { error } = await auth.signOut({scope:'local'});
    if (error) throw Error('未能安全退出，请重试。');
    return {ok:true};
  }
  const result = await request(endpoint, method, data, endpoint === 'login' ? null : session?.access_token);
  if (result.session) {
    const { error } = await auth.setSession(result.session);
    if (error) throw Error('未能建立登录会话，请重新登录。');
    delete result.session;
  }
  return result;
}
