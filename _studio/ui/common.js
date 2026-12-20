export const $ = (selector, root = document) => root.querySelector(selector);
export const app = $('#app');
export const panel = $('#panel');
export const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
export const types = {photo: '纹身实拍', design: '设计稿'};
export const states = {published:'已发布', draft:'草稿', archived:'已下架', trash:'回收站'};
export const accepted = 'image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif';

const paths = {
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  external: 'M5 19 19 5M6 5h13v13',
  prev: 'm15 5-7 7 7 7', next: 'm9 5 7 7-7 7',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  eyeOff: 'M3 3l18 18M10 5q7-1 12 7l-3 4M6 6Q4 8 2 12q5 9 14 6M10 10a3 3 0 0 0 4 4',
  home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  works: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 8.5v.1',
  profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  people: 'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21a8 6 0 0 1 16 0M17 4q6 4 0 8m1 3q4 1 4 6',
  settings: 'M4 7h3m5 0h8M4 17h8m5 0h3M12 7a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0M17 17a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0',
  out: 'M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5',
  plus: 'M5 12h14M12 5v14', close:'M5 5l14 14M5 19 19 5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  photo: 'M8 6l2-3h4l2 3h5v14H3V6zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  design: 'M3 21l2-6L17 3l4 4-12 12-6 2Zm11-15 4 4M5 15l4 4',
  draft: 'M6 3h8l5 5v13H5V3h1m8 0v6h5M9 13h6m-6 4h4',
  upload: 'm6 9 6-6 6 6M12 3v13M3 15v6h18v-6',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  star: 'm12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1z',
};
export function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
}
export const brand = `<div class="brand"><img alt="" src="/assets/fan.png"><div>玄古道印<small>MYSTERIOUS ART</small></div></div>`;
export const preview = `<a class="preview" href="/" target="_blank" rel="noopener">预览网站 ${icon('external')}</a>`;
export const feedback = '<p class="error" role="alert" hidden></p>';
export const closeButton = `<button type="button" class="icon-btn" data-close aria-label="关闭">${icon('close')}</button>`;

export function options(items, selected, title = '') {
  return (title ? `<option value="">${title}</option>` : '') +
    Object.entries(items).map(([v,n]) => `<option value="${escape(v)}" ${v === selected ? 'selected' : ''}>${escape(n)}</option>`).join('');
}
export function avatar(person) {
  return person.avatar ? `<img class="avatar" src="${escape(person.avatar)}" alt="">` :
    `<span class="avatar">${escape(person.name.slice(0,1))}</span>`;
}
export function field(label, name, value = '', attributes = '') {
  return `<label class="field"><span>${label}</span><input name="${name}" value="${escape(value)}" ${attributes}></label>`;
}
export function secret(label, name, isNew = false) {
  return `<div class="field"><label for="secret-${name}">${label}</label><span class="secret">
    <input id="secret-${name}" required type="password" name="${name}" maxlength="128" minlength="8" autocomplete="${isNew?'new':'current'}-password" placeholder="${isNew ? '至少 8 位字符' : '请输入密码'}">
    <button class="icon-btn" type="button" data-eye aria-label="显示${label}">${icon('eye')}</button></span></div>`;
}
document.addEventListener('click', event => {
  const button = event.target.closest('[data-eye]');
  if (!button) return;
  event.preventDefault();
  const input = button.previousElementSibling;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.innerHTML = icon(show ? 'eyeOff' : 'eye');
  button.setAttribute('aria-label', (show ? '隐藏' : '显示') + button.closest('.field').firstElementChild.textContent);
});

let noticeTimer;
export function notify(message) {
  const el = $('#notice');
  clearTimeout(noticeTimer);
  el.textContent = message;
  el.hidden = false;
  noticeTimer = setTimeout(() => { el.hidden = true; }, 3200);
}
export function showError(root, message) {
  const el = $('.error', root);
  if (!el) return notify(message);
  el.textContent = message;
  el.hidden = !message;
  if (message) el.scrollIntoView({block:'nearest'});
}
// Only the public build defines these constants. The offline preview keeps its
// own HttpOnly cookie and never sends local credentials to the hosted project.
export const cloudMode = typeof __SUPABASE_URL__ !== 'undefined';
export async function api(endpoint, method = 'GET', data) {
  if (cloudMode) {
    const { cloudApi } = await import('./cloud.js');
    return cloudApi(endpoint, method, data);
  }
  const body = data instanceof Blob || data instanceof FormData ? data : JSON.stringify(data);
  const headers = typeof body === 'string' ? {'Content-Type':'application/json'} : {};
  let response;
  try { response = await fetch('/api/' + endpoint, {method, headers, body, cache:'no-store'}); }
  catch { throw Error('无法连接本地服务，请确认工作台仍在运行。'); }
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && endpoint !== 'login') location.reload();
  if (!response.ok) throw Error(result.error || '操作没有完成，请重试。');
  return result;
}
export function formAction(form, handler) {
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.hasAttribute('aria-busy')) return;
    showError(form, '');
    const buttons = [...form.querySelectorAll('button')].filter(el=>!el.disabled);
    form.setAttribute('aria-busy','true');
    buttons.forEach(el => {el.disabled = true;});
    try { await handler(new FormData(form), event.submitter?.value); }
    catch (error) { showError(form, error.message); }
    finally {
      buttons.forEach(el => {el.disabled = false;});
      form.removeAttribute('aria-busy');
    }
  };
}
export function showPanel(html, size = '') {
  panel.className = size;
  panel.innerHTML = html;
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
  panel.querySelector('[data-close]').onclick = () => {
    if (panel.requestClose) panel.requestClose();
    else if (panel.dispatchEvent(new Event('cancel', {cancelable:true}))) panel.close();
  };
  panel.onclose = () => {
    panel.onclose = null;
    panel.replaceChildren();
  };
}
export function validateFile(file) {
  if (file.size > 20 * 1024 * 1024) throw Error('每张图片不能超过 20 MB。');
  if (!/\.(jpe?g|png|webp|avif|heic|heif)$/i.test(file.name) && !/^image\/(jpeg|png|webp|avif|heic|heif)$/.test(file.type))
    throw Error('请选择 JPG、PNG、WebP、AVIF 或 HEIC 图片。');
}
