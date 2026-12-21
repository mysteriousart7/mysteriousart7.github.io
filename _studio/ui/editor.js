import { $, api, cloudMode, panel, escape as esc, icon, field, feedback, closeButton, types, states, options,
  showPanel, formAction, notify, showError, accepted, validateFile } from './common.js';

const placements = ['手臂','前臂','臂弯','花臂','肩部','后背','前胸','腰部','大腿','小腿','脚踝','手腕'];
function choices(label,key,value,items) {
  return `${field(label,key,value,`placeholder="选择或输入" maxlength="80" list="${key}-items"`)}
    <datalist id="${key}-items">${items.map(name=>`<option value="${name}">`).join('')}</datalist>`;
}
async function send(data,id) {
  if (cloudMode) {
    const status = $('.saving',panel);
    status.hidden = false;
    status.textContent = data.has('file') ? '正在处理并上传图片…' : '正在保存…';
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
  const work = existing || {kind:'photo', artistId:studio.user.id};
  const published = work.status === 'published';
  const owners = Object.fromEntries(studio.artists.map(a=>[a.id,a.name]));
  showPanel(`<form id="artwork">
    <button type="submit" hidden disabled aria-hidden="true"></button>
    <div class="row modal-head"><h2 id="panel-title">${existing ? '编辑作品' : '上传作品'}</h2>
      <span class="queue">${states[work.status] || ''}</span>${closeButton}</div>
    <div class="editor-body">
      <div class="media-column">
        <label class="picker">
          <input type="file" accept="${accepted}" aria-label="选择作品图片" ${existing ? '' : 'multiple'}>
          <span class="prompt">${icon('upload')}<strong>选择作品图片</strong>
            <small>${existing ? '点此替换' : '可多选，也可以将图片拖到这里'}</small></span>
          <img alt="作品预览" hidden>
          <span class="change" hidden>更换图片</span>
        </label>
        <p class="hint fine">支持 JPG、PNG、WebP、AVIF、HEIC，每张最多 20 MB。自动生成缩略图。新作品默认使用文件修改日期，可在下方调整。</p>
      </div>
      <div class="editor-fields grid">
        ${!existing && studio.artists.length > 1 ? `<label class="field wide"><span>所属纹身师</span><select name="artistId">${options(owners,work.artistId)}</select></label>` : ''}
        <fieldset class="wide"><legend>作品类型</legend><div class="choice">
          ${Object.entries(types).map(([v,name])=>`<label><input type="radio" name="kind" value="${v}" ${v===work.kind?'checked':''}><span>${name}</span></label>`).join('')}
        </div></fieldset>
        <label class="field wide"><span>作品名称</span><input name="title" maxlength="100" placeholder="为作品命名" value="${esc(work.title)}"></label>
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
        <label class="check wide"><input name="featured" type="checkbox" ${work.featured ? 'checked':''}>设为精选作品</label>
        <label class="check wide" id="consent"><input name="consent" type="checkbox" ${work.consent ? 'checked':''}>已取得顾客的照片展示授权</label>
      </div>
    </div>
    ${feedback}
    <div class="modal-actions">
      ${existing && work.status !== 'trash' ? `<button type="submit" value="trash" class="icon-btn delete" aria-label="移到回收站" title="移到回收站">${icon('trash')}</button>` : ''}
      <span class="saving" role="status" hidden></span>
      <div class="actions">
        ${work.status === 'trash' ? '<button class="primary" value="draft">恢复到草稿</button>' :
          `<button class="secondary" value="${published?'archived':'draft'}">${published?'下架作品':'存为草稿'}</button>
           <button class="primary" value="published">${published?'保存修改':'发布作品'}</button>`}
      </div>
    </div>
  </form>`,'art-panel');

  const form = $('#artwork',panel);
  const input = $('.picker input',form);
  const zone = $('.picker',form);
  const image = $('img',zone);
  const queue = $('.queue',form);
  let files = [], index = 0, url, dirty = false, dateEdited = false;
  form.elements.date.addEventListener('input', () => { dateEdited = true; });
  function showImage(src) {
    $('.prompt',zone).hidden = true;
    image.hidden = false;
    $('.change',zone).hidden = false;
    image.onerror = () => {
      image.hidden = true;
      $('.prompt',zone).hidden = false;
      $('.prompt strong',zone).textContent = '已选图片，保存后查看';
      $('.prompt small',zone).textContent = files[index]?.name || '';
    };
    image.src = src;
  }
  if (work.image) showImage(work.image);
  function showFile() {
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(files[index]);
    showImage(url);
    // Browser File exposes lastModified, not the filesystem creation time.
    // Never override a date the artist entered or an existing work's date.
    if (!existing && !dateEdited) {
      const d = new Date(files[index].lastModified || Date.now());
      form.elements.date.value = [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
    }
    queue.textContent = files.length > 1 ? `第 ${index+1} / ${files.length} 张，逐张保存` : states[work.status] || '';
    form.elements.consent.checked = false;
    dirty = true;
  }
  function choose(list) {
    if (!list.length) return;
    try {
      const selection = existing ? [list[0]] : Array.from(list);
      selection.forEach(validateFile);
      if (files.length > index+1 && selection.length === 1) files[index] = selection[0];
      else { files = selection; index = 0; }
      showError(form,'');
      showFile();
    } catch (e) { showError(form,e.message); }
    input.value = '';
  }
  input.onchange = () => choose(input.files);
  zone.ondragover = e => {e.preventDefault(); zone.classList.add('over');};
  zone.ondragleave = () => zone.classList.remove('over');
  zone.ondrop = e => {e.preventDefault(); zone.classList.remove('over'); choose(e.dataTransfer.files);};
  function showConsent() { $('#consent',form).hidden = form.elements.kind.value !== 'photo'; }
  showConsent();
  form.oninput = () => {dirty = true; showConsent();};
  panel.oncancel = e => {
    if (form.hasAttribute('aria-busy') || (dirty && !confirm('关闭将放弃尚未保存的内容，确定关闭吗？'))) e.preventDefault();
  };
  panel.onclose = () => {
    if (url) URL.revokeObjectURL(url);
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
    if (!existing && !files[index]) throw Error('请先选择作品图片。');
    if (status === 'published') {
      const required = ['title','description','placement'];
      const key = required.find(k=>!data.get(k).trim());
      if (key) { form.elements[key].focus(); throw Error('发布前请填写名称、简介和部位。'); }
      if (data.get('kind') === 'photo' && !data.has('consent')) throw Error('发布实拍前，请确认已取得顾客的照片展示授权。');
    }
    if (files[index]) data.set('file',files[index]);
    data.set('status',status);
    data.set('featured',String(data.has('featured')));
    data.set('consent',String(data.get('kind')==='photo' && data.has('consent')));
    await send(data,work.id);
    if (index + 1 < files.length) {
      index++;
      dateEdited = false;
      for (const key of ['title','description']) form.elements[key].value = '';
      form.elements.featured.checked = false;
      showFile();
      panel.scrollTop = 0;
      form.elements.title.focus();
      await refresh();
    } else {
      await complete(status==='draft' ? '已保存到草稿' : status==='archived' ? '作品已下架' : published ? '修改已保存' : '作品已发布到网站');
    }
  });
}
