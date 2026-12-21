import { $, app, panel, escape as esc, brand, preview, icon, avatar, field, secret, feedback,
  closeButton, types, states, options, api, showPanel, formAction, notify, accepted, validateFile } from './common.js';
import { editWork } from './editor.js';

let studio, profileId, view, filters = {};
const links = {home:'工作台', works:'我的作品', profile:'个人资料', people:'纹身师管理', settings:'账号设置'};
const isAdmin = () => studio.user.role === 'admin';
const isOwner = () => isAdmin() && studio.user.id === 'yuqi' && studio.user.username === 'admin';
const person = id => studio.artists.find(a => a.id === id);
const authorList = () => Object.fromEntries(studio.artists.map(a=>[a.id,a.name]));
const heading = (title,action = '') => `<div class="page-head"><h1>${esc(title)}</h1>${action}</div>`;
const uploadButton = `<button type="button" class="primary" data-upload>${icon('plus')}上传作品</button>`;

function access({covers = []}) {
  const title = '登录工作台';
  document.title = title + ' · 玄古道印';
  app.innerHTML = `<main class="access">
    <section class="art" aria-label="作品选览">
      <div class="art-image"></div>${brand}
      <div class="art-foot" ${covers.length ? '' : 'hidden'}>
        <div class="art-title" aria-live="polite"></div>
        <div class="switch" ${covers.length > 1 ? '' : 'hidden'}>
          <span lang="en" class="counter"></span>
          <button type="button" class="round" data-step="-1" aria-label="上一张作品">${icon('prev')}</button>
          <button type="button" class="round" data-step="1" aria-label="下一张作品">${icon('next')}</button>
        </div>
      </div>
    </section>
    <div class="access-form">
      <header>${preview}</header>
      <form class="credentials">
        <p class="eyebrow" lang="en">Artist Studio</p>
        <h1>${title}</h1>
        <p class="lead">使用工作室分配的用户名和密码登录。</p>
        ${field('用户名', 'username', '', 'placeholder="请输入用户名" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" required')}
        ${secret('密码','password')}
        ${feedback}
        <button type="submit" class="primary full">登录工作台${icon('arrow')}</button>
        <p class="private">${icon('lock')}仅限工作室成员使用</p>
      </form>
    </div>
  </main>`;
  let index = 0;
  function showCover(step) {
    if (!covers.length) {
      $('.art-image').innerHTML = '<img class="wordmark" src="/assets/wordmark.png" alt="">';
      return;
    }
    index = (index + step + covers.length) % covers.length;
    const c = covers[index];
    $('.art-image').innerHTML = `<img src="${esc(c.image)}" alt="${esc(c.title)}" fetchpriority="high">`;
    $('.art-title').innerHTML = `<strong>${esc(c.title)}</strong><small>${esc(c.author)} &nbsp; / &nbsp; 纹身实拍</small>`;
    $('.counter').innerHTML = `<b>${String(index+1).padStart(2,'0')}</b> / ${String(covers.length).padStart(2,'0')}`;
  }
  showCover(0);
  $('.switch').onclick = e => {
    const button = e.target.closest('[data-step]');
    if (button) showCover(Number(button.dataset.step));
  };
  formAction($('.credentials'),async data=>{
    const password = data.get('password');
    await api('login','POST',{username:data.get('username').trim().toLowerCase(),password});
    await refresh('home');
  });
}

function cards(items) {
  if (!items.length) return `<div class="empty">${icon('works')}<p>这里还没有作品</p></div>`;
  return `<div class="cards">${items.map(work => `<button class="card" data-work="${esc(work.id)}" aria-label="编辑作品 ${esc(work.title || '未命名作品')}">
    <span class="picture">
      <img src="${esc(work.thumb)}" srcset="${esc(work.srcset)}" sizes="(max-width:680px) 44vw, (max-width:1080px) 29vw, 21vw" alt="" loading="lazy">
      ${work.status !== 'published' ? `<small class="badge">${states[work.status]}</small>` : ''}
      ${work.media?.some(m => m.type === 'video') ? '<small class="media-badge">含视频</small>' :
        work.media?.length > 1 ? '<small class="media-badge">组图</small>' : ''}
    </span>
    <span class="card-line"><strong>${esc(work.title || '未命名作品')}</strong>${icon('design')}</span>
    <span class="meta">${esc([work.placement,person(work.artistId)?.name,work.date].filter(Boolean).join(' · ') || types[work.kind])}</span>
  </button>`).join('')}</div>`;
}

function home() {
  const {works,user} = studio;
  const stats = [['photo',types.photo],['design',types.design],['draft','草稿']];
  return `${heading('你好，' + user.name,uploadButton)}
    <div class="numbers">${stats.map(([type,name])=>{
      const count = works.filter(w=>type === 'draft' ? w.status === 'draft' : w.kind === type && w.status === 'published').length;
      return `<button data-stat="${type}"><span>${icon(type)}${name}</span><b>${count}</b>${icon('next')}</button>`;
    }).join('')}</div>
    <div class="subhead"><h2>最近发布</h2><button class="subtle" data-view="works">全部作品 ${icon('arrow')}</button></div>
    ${cards(works.filter(w=>w.status === 'published').slice(0,8))}`;
}
function worksPage() {
  return `${heading(isAdmin() ? '作品管理' : '我的作品',uploadButton)}
    <div class="filter-bar">
      <label class="search">${icon('search')}<input type="search" name="q" placeholder="搜索作品名、部位或简介" aria-label="搜索作品" value="${esc(filters.q)}"></label>
      <select aria-label="类型" name="kind">${options(types,filters.kind,'全部类型')}</select>
      <select aria-label="状态" name="status">${options(states,filters.status,'全部状态')}</select>
      ${isAdmin() && studio.artists.length > 1 ? `<select name="artistId" aria-label="纹身师">${options(authorList(),filters.artistId,'全部纹身师')}</select>` : ''}
      <button class="subtle" data-reset>重置</button>
    </div><div id="results"></div>`;
}
function filterResults() {
  const matches = studio.works.filter(w=>{
    if (filters.status ? w.status !== filters.status : w.status === 'trash') return false;
    if (filters.kind && w.kind !== filters.kind) return false;
    if (filters.artistId && w.artistId !== filters.artistId) return false;
    return !filters.q || [w.title,w.placement,w.description,w.style].join(' ').toLowerCase().includes(filters.q.trim().toLowerCase());
  });
  matches.sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  $('#results').innerHTML = `<p class="total">共 ${matches.length} 件作品</p>${cards(matches)}`;
}

function profilePage() {
  const a = person(profileId) || studio.user;
  return `${heading(a.id === studio.user.id ? '个人资料' : '编辑资料 · '+a.name,
    a.active ? `<a class="subtle" target="_blank" rel="noopener" href="/artist.html?artist=${encodeURIComponent(a.id)}">预览个人主页 ${icon('external')}</a>` : '')}
    <form class="sheet" id="profile">
      <div class="portrait">${avatar(a)}
        <label class="secondary file-label">更换头像<input type="file" name="avatar" accept="${accepted}"></label>
        <span class="hint">建议上传方形肖像</span>
      </div>
      <div class="grid">
        ${field('艺名','name',a.name,'required maxlength="40"')}
        ${field('英文艺名','englishName',a.englishName,'maxlength="60"')}
        ${field('所在城市','city',a.city,'maxlength="60"')}
        ${field('擅长风格','specialty',a.specialty,'placeholder="如 新中式、水墨" maxlength="100"')}
        <label class="field wide"><span>个人简介</span><textarea rows="6" name="bio" maxlength="1600">${esc(a.bio)}</textarea></label>
        ${field('Instagram','instagram',a.instagram,'maxlength="120"')}
        ${field('小红书','xiaohongshu',a.xiaohongshu,'maxlength="120"')}
      </div>
      <label class="check"><input name="available" type="checkbox" ${a.available ? 'checked':''}>目前接受预约</label>
      ${feedback}<button class="primary">保存资料</button>
    </form>`;
}
function wireProfile() {
  const a = person(profileId) || studio.user;
  const file = $('#profile input[type=file]');
  file.onchange = () => {
    const image = file.files[0];
    if (!image) return;
    try { validateFile(image); } catch (e) {file.value = ''; notify(e.message); return;}
    const picture = new Image();
    const href = URL.createObjectURL(image);
    picture.className = 'avatar';
    picture.onload = () => URL.revokeObjectURL(href);
    picture.onerror = () => {URL.revokeObjectURL(href); picture.replaceWith(document.createTextNode('已选择照片'));};
    picture.src = href;
    $('.portrait .avatar')?.replaceWith(picture);
  };
  formAction($('#profile'), async data=>{
    const path = 'artists/' + a.id;
    const {avatar:file, ...values} = Object.fromEntries(data);
    values.available = Boolean(values.available);
    await api(path,'PATCH',values);
    if (file?.size) await api(path + '/avatar','POST',file);
    await refresh();
    notify('个人资料已保存');
  });
}
function peoplePage() {
  return `${heading('纹身师管理',`<button class="primary" data-invite>${icon('plus')}添加纹身师</button>`)}
    <div class="people">${studio.artists.map(a=>`<article>
      ${avatar(a)}
      <div class="person"><strong>${esc(a.name)}</strong><small>${esc(a.username || '尚未开通登录')}</small></div>
      <span class="meta">${a.role === 'admin' ? (a.id === 'yuqi' ? '店主' : '管理员') : '纹身师'} · ${a.active ? '已启用' : '已停用'}</span>
      <div class="actions"><button class="subtle" data-edit="${esc(a.id)}">编辑资料</button>
      ${a.active && !a.username && a.role === 'artist' && a.id !== 'yuqi' ? `<button class="subtle" data-invite="${esc(a.id)}">开通登录</button>` : ''}
      ${isOwner() && a.id !== 'yuqi' && a.username && (a.active || a.role === 'admin') ?
        `<button class="subtle role-action" data-role="${esc(a.id)}">${a.role === 'admin' ? '撤销管理员' : '设为管理员'}</button>` : ''}
      ${a.role!=='admin' && a.id !== 'yuqi'?`<button class="subtle" data-toggle="${esc(a.id)}">${a.active?'停用':'启用'}</button>`:''}</div>
    </article>`).join('')}</div>`;
}
function changeRole(artist) {
  const promote = artist.role !== 'admin';
  const action = promote ? '设为管理员' : '撤销管理员';
  showPanel(`<form class="compact"><div class="row"><h2 id="panel-title">${action}</h2>${closeButton}</div>
    <p><strong>${esc(artist.name)}</strong> · ${esc(artist.username)}</p>
    <p class="hint">${promote ? '管理员可以管理所有纹身师的作品和资料、创建账号，以及启用或停用普通账号。只有店主能授予或撤销管理员权限。' :
      '撤销后，对方只能管理自己的资料和作品。已发布的作品会保留。'}</p>
    ${feedback}<button class="primary full">确认${action}</button></form>`);
  formAction($('form', panel), async () => {
    await api('artists/' + artist.id + '/role', 'PATCH', {role: promote ? 'admin' : 'artist'});
    panel.close();
    await refresh('people');
    notify(promote ? artist.name + ' 已设为管理员' : '已撤销 ' + artist.name + ' 的管理员权限');
  });
}
function newPerson(profile) {
  const action = profile ? '开通登录' : '添加纹身师';
  showPanel(`<form class="compact"><div class="row"><h2 id="panel-title">${action}</h2>${closeButton}</div>
    ${field('艺名','name',profile?.name,profile ? 'disabled' : 'required maxlength="40"')}
    ${field('用户名','username',profile?.id.length <= 32 ? profile.id : '', 'required minlength="2" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false"')}
    ${secret('初始密码','password',true)}
    <p class="hint">用户名为 2 至 32 位，以英文字母或数字开头，可包含点、下划线和短横线。首次登录后可在账号设置中修改密码。</p>
    ${feedback}<button class="primary full">${profile ? action : '创建账号'}</button></form>`);
  formAction($('form',panel),async data=>{
    if (profile) data.set('artistId', profile.id);
    await api('artists','POST',Object.fromEntries(data)); panel.close();
    await refresh(); notify(profile ? '登录已开通' : '已添加纹身师');
  });
}
function settings() {
  return `${heading('账号设置')}
    <form class="sheet narrow" id="password"><h2>修改密码</h2>
      <p class="hint">${esc(studio.user.username)}</p>
      ${secret('当前密码','currentPassword')}
      ${secret('新密码','password',true)}
      ${secret('确认新密码','confirm',true)}
      ${feedback}<button class="primary">保存新密码</button>
    </form>
    <button class="subtle logout" data-logout>${icon('out')}退出登录</button>`;
}

function render(next) {
  view = next;
  const title = view === 'works' && isAdmin() ? '作品管理' : links[view];
  document.title = title + ' · 玄古道印';
  app.innerHTML = `<div class="workspace">
    <aside>${brand}<nav aria-label="工作台导航">
      ${Object.entries(links).filter(([id])=>id !== 'people' || isAdmin()).map(([id,name])=>
        `<button data-view="${id}" ${id === view?'aria-current="page"':''}>${icon(id)}${id === 'works' && isAdmin() ? '作品管理' : name}</button>`).join('')}
    </nav>
    <div class="signed-in">${avatar(studio.user)}
      <div><strong>${esc(studio.user.name)}</strong><small>${isAdmin()?'管理员':'纹身师'}</small></div>
      <button class="icon-btn" data-logout aria-label="退出登录" title="退出登录">${icon('out')}</button>
    </div></aside>
    <div class="desk">
      <header class="top">${brand}<span class="local">纹身师工作台</span>${preview}</header>
      <main class="content">${({home,works:worksPage,profile:profilePage,people:peoplePage,settings})[view]()}</main>
    </div></div>`;
  if (view === 'works') {
    filterResults();
    $('.filter-bar').oninput = e => {
      filters[e.target.name] = e.target.value;
      filterResults();
    };
  }
  if (view === 'profile') wireProfile();
  if (view === 'settings') formAction($('#password'),async data=>{
    const {currentPassword,password,confirm} = Object.fromEntries(data);
    if (password !== confirm) throw Error('两次输入的新密码不一致。');
    await api('password','POST',{currentPassword,password});
    $('#password').reset(); notify('登录密码已更新');
  });
}
async function refresh(next = view) {
  studio = await api('studio');
  if (!isAdmin()) {
    if (next === 'people') next = 'home';
    profileId = studio.user.id;
    delete filters.artistId;
  }
  render(next);
}

app.addEventListener('click',async event=>{
  const button = event.target.closest('button');
  if (!button || !studio) return;
  const d = button.dataset;
  try {
    if (d.view || d.stat || 'reset' in d || d.edit) {
      filters = d.stat ? (d.stat === 'draft' ? {status:'draft'} : {status:'published',kind:d.stat}) : {};
      profileId = d.edit || studio.user.id;
      render(d.edit ? 'profile' : d.view || 'works');
      window.scrollTo(0,0);
    }
    if ('logout' in d) {await api('logout','POST'); location.reload();}
    if (d.work || 'upload' in d) editWork(studio,studio.works.find(w=>w.id === d.work),refresh);
    if ('invite' in d) newPerson(person(d.invite));
    if (d.role && isOwner()) changeRole(person(d.role));
    if (d.toggle) {
      const a = person(d.toggle);
      if (a.active && !confirm('停用「'+a.name+'」后，对方无法登录，个人资料和作品将从网站隐藏。继续吗？')) return;
      await api('artists/'+a.id,'PATCH',{active:!a.active}); await refresh();
      notify(a.active?'账号已停用':'账号已启用');
    }
  } catch(e) { notify(e.message); }
});
async function start() {
  try {
    const session = await api('session');
    if (session.user) await refresh('home'); else access(session);
  } catch (e) {
    app.innerHTML = `<div class="loading"><p>${esc(e.message)}</p><button class="secondary">重试</button></div>`;
    $('button',app).onclick = start;
  }
}
start();
