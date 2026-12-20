import { createClient } from '@supabase/supabase-js';

const url = __SUPABASE_URL__;
const key = __SUPABASE_PUBLISHABLE_KEY__;
const { auth } = createClient(url, key, {
  auth: { detectSessionInUrl: false, storage: sessionStorage, storageKey: 'ma-studio-session' }
});

// Re-encode to strip GPS/EXIF. Do not send an unprocessed source file on failure.
function encode(image, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw Error('图片过大，请缩小后重试。');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (!blob?.size || blob.size > 20 * 1024 * 1024) reject(Error('处理后的图片过大，请缩小后重新上传。'));
      else resolve(blob);
    }, 'image/jpeg', quality);
  });
}

async function prepareMedia(data) {
  const avatar = data instanceof Blob;
  const source = avatar ? data : data.get('file');
  if (!source) return Object.fromEntries(data);
  if (!source.size || source.size > 20 * 1024 * 1024) throw Error('图片不能为空或超过 20 MB。');
  let image;
  try { image = await createImageBitmap(source, {imageOrientation:'from-image'}); }
  catch { throw Error('浏览器无法读取这张图片，请转成 JPG 或 PNG 后上传。'); }
  try {
    if (image.width * image.height > 60_000_000 || Math.max(image.width, image.height) > 16383) {
      throw Error('图片尺寸过大，请缩小到 6000 万像素以内，最长边不超过 16383 像素。');
    }
    if (avatar) return await encode(image, 1000, .9);
    const form = new FormData();
    for (const [k,v] of data) if (typeof v === 'string') form.set(k,v);
    form.set('width', String(image.width));
    form.set('height', String(image.height));
    form.set('file', await encode(image, 16383, .94), 'full.jpg');
    form.set('thumb', await encode(image, 640, .82), 'thumb.jpg');
    return form;
  } finally { image.close(); }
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
      .map(w => ({image:w.image, title:w.title, author:names.get(w.artistId)}));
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
