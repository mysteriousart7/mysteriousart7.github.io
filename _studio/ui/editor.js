import { $, api, cloudMode, panel, escape as esc, icon, field, feedback, closeButton, types, states, options,
  showPanel, formAction, notify, showError, accepted, validateFile } from './common.js';

const placements = ['手臂','前臂','臂弯','花臂','肩部','后背','前胸','腰部','大腿','小腿','脚踝','手腕'];
const MiB = 1024 * 1024;
const maxItems = 9;
const requiredMark = '<span class="required-mark" aria-hidden="true">*</span>';

function today(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

function selection(files, items) {
  if (items.length + files.length > maxItems) throw Error('每件作品最多添加 9 张图片或视频。');
  let bytes = items.reduce((sum, item) => sum + (item.file?.size || 0), 0);
  return Array.from(files, file => {
    if (!file.size || file.size > 20 * MiB) throw Error('文件不能为空，单个文件不能超过 20 MB。');
    bytes += file.size;
    if (bytes > 22 * MiB) throw Error('一次最多新增 22 MB 文件。可以先保存，再编辑这件作品继续添加。');
    // Some mobile pickers only supply an extension. Never infer a different video codec.
    const format = file.type.match(/^video\/(mp4|webm)$/i)?.[1] ||
      (!file.type && file.name.match(/\.(mp4|webm)$/i)?.[1]);
    if (format) {
      const type = 'video/' + format.toLowerCase();
      return {type:'video', file:file.type === type ? file : file.slice(0, file.size, type)};
    }
    if (file.type.startsWith('video/')) throw Error('请选择可在浏览器播放的 MP4 或 WebM 视频。');
    validateFile(file);
    return {type:'image', file};
  });
}

// Draw a frame from the local file. No video or frame leaves the browser until save.
async function posterFor(src) {
  const video = document.createElement('video');
  const canvas = document.createElement('canvas');
  let timer;
  try {
    video.muted = video.playsInline = true;
    video.preload = 'auto';
    await new Promise((resolve, reject) => {
      timer = setTimeout(reject, 15000);
      video.onerror = reject;
      video.onloadedmetadata = () => {
        if (!video.videoWidth || !video.videoHeight) return reject();
        if (Number.isFinite(video.duration) && video.duration > 0) {
          video.onseeked = resolve;
          video.currentTime = Math.min(.25, video.duration / 2);
        } else if (video.readyState >= 2) resolve();
        else video.onloadeddata = resolve;
      };
      video.src = src;
    });
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .82));
    if (!blob?.size || blob.size > MiB || blob.type !== 'image/jpeg') throw Error();
    return blob;
  } catch {
    throw Error('无法读取视频画面，请将视频转为浏览器可播放的 MP4 或 WebM 后重试。');
  } finally {
    clearTimeout(timer);
    video.onloadedmetadata = video.onloadeddata = video.onseeked = video.onerror = null;
    video.removeAttribute('src');
    video.load();
    canvas.width = canvas.height = 0;
  }
}

async function attachMedia(data, items, originals, work) {
  if (!items.length) throw Error('请先选择作品图片或视频。');
  if (items.length === originals.length && items.every((item,i) => item.old === i)) return;
  const order = [];
  let count = 0;
  for (const item of items) {
    if (!item.file) {
      order.push('old:' + item.old);
      continue;
    }
    order.push('new:' + count);
    if (item.type === 'video') {
      item.poster ||= await posterFor(item.image);
      data.set('thumb' + count, item.poster, 'thumb.jpg');
      data.set('file' + count, item.file, item.file.type === 'video/webm' ? 'full.webm' : 'full.mp4');
    } else data.set('file' + count, item.file);
    count++;
  }
  data.set('mediaOrder', JSON.stringify(order));
  if (work.id) {
    if (!work.mediaVersion) throw Error('未找到作品版本，请刷新工作台后重试。');
    data.set('mediaVersion', String(work.mediaVersion));
  }
}

function choices(label,key,value,items) {
  return `${field(label,key,value,`placeholder="选择或输入" maxlength="80" list="${key}-items"`)}
    <datalist id="${key}-items">${items.map(name=>`<option value="${name}">`).join('')}</datalist>`;
}
async function send(data,id) {
  if (cloudMode) {
    const status = $('.saving',panel);
    status.hidden = false;
    status.textContent = data.has('file0') ? '正在处理并上传…' : '正在保存…';
    try {
      const result = await api(id ? 'works/' + id : 'works', id ? 'PATCH' : 'POST', data);
      return result.work;
    } finally { status.hidden = true; }
  }
  return new Promise((resolve,reject)=>{
    const req = new XMLHttpRequest();
    const status = $('.saving',panel);
    status.hidden = false;
    status.textContent = '正在保存…';
    req.open(id ? 'PATCH':'POST', '/api/works'+(id ? '/' + id : ''));
    req.responseType = 'json';
    req.upload.onprogress = e => {
      if (e.lengthComputable) status.textContent = e.loaded === e.total ? '正在处理…' : '上传 '+Math.floor(100*e.loaded/e.total)+'%';
    };
    req.onerror = () => reject(Error('未能上传，请检查本地服务后重试。'));
    req.onload = () => {
      if (req.status === 401) location.reload();
      if (req.status >= 200 && req.status < 300) resolve(req.response.work);
      else reject(Error(req.response?.error || '作品保存失败，请重试。'));
    };
    req.onloadend = () => { status.hidden = true; };
    req.send(data);
  });
}

export function editWork(studio, existing, refresh) {
  const work = existing || {kind:'photo', artistId:studio.user.id, date:today()};
  const published = work.status === 'published';
  const owners = Object.fromEntries(studio.artists.map(a=>[a.id,a.name]));
  showPanel(`<form id="artwork">
    <button type="submit" hidden disabled aria-hidden="true"></button>
    <div class="row modal-head"><h2 id="panel-title">${existing ? '编辑作品' : '上传作品'}</h2>
      <span class="queue" role="status"></span>${closeButton}</div>
    <div class="editor-body">
      <div class="media-column">
        <div class="media-stage" hidden></div>
        <div class="media-tools" hidden>
          <div class="media-strip" role="group" aria-label="选择预览内容"></div>
          <div class="media-actions">
            <button type="button" class="icon-btn" data-move="prev" title="前移" aria-label="前移">${icon('prev')}</button>
            <button type="button" class="icon-btn" data-move="next" title="后移" aria-label="后移">${icon('next')}</button>
            <button type="button" data-move="first">设为封面</button>
            <button type="button" class="delete" data-move="remove">移除</button>
          </div>
        </div>
        <label class="picker">
          <input type="file" accept="${accepted},video/mp4,video/webm,.mp4,.webm" aria-label="添加图片或视频" multiple>
          <span class="prompt">${icon('upload')}<strong><span class="picker-label">添加图片或视频</span>${requiredMark}</strong>
            <small>可多选或拖入，第一项作为封面</small></span>
        </label>
        <p class="hint fine">支持 JPG、PNG、WebP、AVIF、HEIC 图片及 MP4、WebM 视频。每件作品最多 9 项，单个文件最多 20 MB，每次新增合计最多 22 MB。</p>
        <p class="hint fine video-note" hidden>视频将按原文件上传，可能包含声音和位置信息。请在上传前移除不想公开的内容。</p>
      </div>
      <div class="editor-fields grid">
        ${!existing && studio.artists.length > 1 ? `<label class="field wide"><span>所属纹身师${requiredMark}</span><select name="artistId" required>${options(owners,work.artistId)}</select></label>` : ''}
        <fieldset class="wide"><legend>作品类型${requiredMark}</legend><div class="choice">
          ${Object.entries(types).map(([v,name])=>`<label><input type="radio" name="kind" value="${v}" required ${v===work.kind?'checked':''}><span>${name}</span></label>`).join('')}
        </div></fieldset>
        <label class="field wide"><span>作品名称${requiredMark}</span><input name="title" required maxlength="100" placeholder="为作品命名" value="${esc(work.title)}"></label>
        <label class="field wide"><span>一句话简介</span><textarea rows="3" name="description" placeholder="简要描述画面与设计灵感" maxlength="500">${esc(work.description)}</textarea></label>
        ${choices('纹身部位','placement',work.placement,placements)}
        ${field('作品日期','date',work.date,'type="date"')}
        <details class="wide">
          <summary>更多信息<span>风格、色彩与尺寸</span></summary>
          <div class="grid">
            ${field('风格','style',work.style,'placeholder="如 新中式、水墨" maxlength="160"')}
            ${field('色彩','color',work.color,'placeholder="如 黑金" maxlength="80"')}
            ${field('尺寸','size',work.size,'placeholder="如 15 × 20 cm" maxlength="80"')}

          </div>
        </details>
      </div>
    </div>
    ${feedback}
    <div class="modal-actions">
      ${existing && work.status !== 'trash' ? `<button type="submit" formnovalidate value="trash" class="icon-btn delete" aria-label="移到回收站" title="移到回收站">${icon('trash')}</button>` : ''}
      <span class="saving" role="status" hidden></span>
      <div class="actions">
        ${work.status === 'trash' ? '<button class="primary" formnovalidate value="draft">恢复到草稿</button>' :
          `<button class="secondary" formnovalidate value="${published?'archived':'draft'}">${published?'下架作品':'存为草稿'}</button>
           <button class="primary" value="published">${published?'保存修改':'发布作品'}</button>`}
      </div>
    </div>
  </form>`,'art-panel');

  const form = $('#artwork',panel);
  const input = $('.picker input',form);
  const zone = $('.media-column',form);
  const stage = $('.media-stage',zone);
  const strip = $('.media-strip',zone);
  const tools = $('.media-tools',zone);
  const picker = $('.picker',zone);
  const originals = work.media?.length ? work.media : work.image ? [work] : [];
  const items = originals.map((item,old) => ({...item, old}));
  let current = 0, dirty = false;

  function display() {
    const item = items[current];
    const full = items.length === maxItems;
    $('.queue', form).textContent = [states[work.status], item && `第 ${current+1} 项，共 ${items.length} 项`].filter(Boolean).join(' · ');
    stage.hidden = tools.hidden = !item;
    picker.hidden = input.disabled = full;
    picker.classList.toggle('append-media', !!item);
    input.ariaRequired = String(!item);
    $('.picker-label',picker).textContent = item ? '继续添加' : '添加图片或视频';
    $('.required-mark',picker).hidden = !!item;
    $('.video-note',zone).hidden = !items.some(entry => entry.file && entry.type === 'video');
    $('video',stage)?.pause();
    stage.replaceChildren();
    strip.replaceChildren();
    if (!item) return;
    if (item.type === 'video') {
      stage.innerHTML = `<video controls playsinline preload="metadata" aria-label="视频预览"
        ${item.thumb ? 'poster="' + esc(item.thumb) + '"' : ''} src="${esc(item.image)}"></video>`;
    } else {
      const image = new Image();
      image.alt = '作品预览';
      image.onerror = () => {
        if (image.parentNode === stage) stage.textContent = item.file ? '已选择图片，当前浏览器无法预览' : '图片暂时无法预览';
      };
      stage.append(image);
      image.src = item.image;
    }
    strip.innerHTML = items.map((entry,i) => {
      const video = entry.type === 'video';
      const source = entry.thumb || (!video && entry.image);
      const label = `第 ${i+1} 项，${video ? '视频' : '图片'}${!i ? '，封面' : ''}`;
      return `<button type="button" aria-label="${label}" data-index="${i}" aria-pressed="${i===current}">
        ${source ? '<img alt="" src="' + esc(source) + '">' : ''}
        ${video ? '<span aria-hidden="true">▶</span>' : ''}${!i ? '<small>封面</small>' : ''}
      </button>`;
    }).join('');
    const selected = strip.children[current];
    strip.scrollLeft = selected.offsetLeft - (strip.clientWidth - selected.offsetWidth) / 2;
    $('[data-move="prev"]',tools).disabled = current === 0;
    $('[data-move="next"]',tools).disabled = current === items.length - 1;
    const cover = $('[data-move="first"]',tools);
    cover.disabled = current === 0;
    cover.textContent = current ? '设为封面' : '当前封面';
  }

  function release(item) {
    if (item.file) URL.revokeObjectURL(item.image);
  }
  function choose(list) {
    if (!list.length || form.hasAttribute('aria-busy')) return;
    try {
      const additions = selection(list,items);
      current = items.length;
      for (const entry of additions) items.push({...entry, image:URL.createObjectURL(entry.file)});
      dirty = true;
      showError(form,'');
      display();
    } catch (e) { showError(form,e.message); }
    input.value = '';
  }
  input.onchange = () => choose(input.files);
  zone.ondragover = e => { e.preventDefault(); zone.classList.add('over'); };
  zone.ondragleave = e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('over'); };
  zone.ondrop = e => { e.preventDefault(); zone.classList.remove('over'); choose(e.dataTransfer.files); };
  strip.onclick = e => {
    const button = e.target.closest('[data-index]');
    if (!button || form.hasAttribute('aria-busy')) return;
    current = Number(button.dataset.index);
    display();
    strip.children[current].focus({preventScroll:true});
  };
  $('.media-actions',tools).onclick = e => {
    const action = e.target.closest('[data-move]')?.dataset.move;
    if (!action || form.hasAttribute('aria-busy')) return;
    const [item] = items.splice(current,1);
    if (action === 'remove') {
      release(item);
      current = Math.max(0,Math.min(current,items.length-1));
    } else {
      current = action === 'first' ? 0 : current + (action === 'prev' ? -1 : 1);
      items.splice(current,0,item);
    }
    dirty = true;
    showError(form,'');
    display();
    (strip.children[current] || input).focus({preventScroll:true});
  };
  display();
  form.oninput = e => { if (e.target !== input) dirty = true; };
  panel.oncancel = e => {
    if (form.hasAttribute('aria-busy') || (dirty && !confirm('关闭将放弃尚未保存的内容，确定关闭吗？'))) e.preventDefault();
  };
  panel.onclose = () => {
    $('video',stage)?.pause();
    items.forEach(release);
    panel.oncancel = panel.onclose = null;
    panel.replaceChildren();
  };
  async function complete(message) {
    panel.close();
    await refresh();
    notify(message);
  }
  formAction(form,async (data,status)=>{
    if (status === 'trash') {
      if (!confirm('移到回收站后作品将从网站隐藏，可以恢复为草稿。')) return;
      const request = new FormData();
      request.set('status','trash');
      await send(request,work.id);
      return complete('已移到回收站');
    }
    if (!status) return;
    if (status === 'archived' && !confirm('下架后，这件作品将从网站隐藏。确定下架吗？')) return;
    if (status === 'published' && !data.get('title').trim()) {
      form.elements.title.focus();
      throw Error('发布前请填写作品名称。');
    }
    const progress = $('.saving',form);
    progress.textContent = '正在准备文件…';
    progress.hidden = false;
    try {
      await attachMedia(data, items, originals, work);
      data.set('status', status);
      await send(data,work.id);
    } finally { progress.hidden = true; }
    await complete(status==='draft' ? '已保存到草稿' : status==='archived' ? '作品已下架' : published ? '修改已保存' : '作品已发布到网站');
  });
}
