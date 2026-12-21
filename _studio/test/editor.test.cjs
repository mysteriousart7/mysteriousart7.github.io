'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');

const path = join(__dirname, '../ui');
const editor = readFileSync(join(path, 'editor.js'), 'utf8');
const source = buildSync({
  stdin: { contents: editor + '\nexport { selection, attachMedia };', resolveDir: path },
  bundle:true, write:false, format:'cjs', platform:'browser', external:['@supabase/supabase-js']
}).outputFiles[0].text;

function fixture({unreadable = false} = {}) {
  const elements = new Map(), frames = [], released = [];
  function querySelector(selector) {
    if (selector === 'video') return null;
    if (!elements.has(selector)) elements.set(selector,{
      querySelector, replaceChildren() {}, showModal() {}, classList:{toggle() {}}
    });
    return elements.get(selector);
  }
  const module = {exports:{}};
  const document = {
    querySelector, addEventListener() {},
    createElement(tag) {
      if (tag === 'video') return {
        videoWidth:1080, videoHeight:1920, duration:5,
        set src(url) { this.url = url; unreadable ? this.onerror() : this.onloadedmetadata(); },
        set currentTime(time) { this.time = time; this.onseeked(); },
        removeAttribute(name) { if (name === 'src') released.push(this.url); }, load() {}
      };
      assert.equal(tag,'canvas');
      return {
        getContext:()=>({drawImage(video,x,y,width,height) { frames.push([video.url,width,height]); }}),
        toBlob(cb,type) { cb(new Blob(['still frame'],{type})); }
      };
    }
  };
  // The artist is just past midnight locally, while the UTC day is still the 5th.
  class Clock extends Date {
    constructor() { super('2026-01-05T16:05:00Z'); }
    getFullYear() { return 2026; }
    getMonth() { return 0; }
    getDate() { return 6; }
  }
  runInNewContext(source,{module, document, Date:Clock, Blob, FormData, setTimeout, clearTimeout});
  return {...module.exports, frames, released, panel:querySelector('#panel')};
}

test('作品表单默认当地今天，编辑时保留原日期，图片与视频共用可多选的上传控件', () => {
  const {editWork,panel} = fixture();
  const studio = {user:{id:'yuqi'}, artists:[{id:'yuqi',name:'与栖'}]};
  editWork(studio);
  assert.match(panel.innerHTML,/name="date" value="2026-01-06" type="date"/);
  assert.match(panel.innerHTML,/type="file"[^>]+video\/mp4,video\/webm[^>]+multiple/);
  assert.doesNotMatch(panel.innerHTML,/name="(?:consent|featured)"/);
  editWork(studio,{id:'work', date:'2024-12-01', kind:'photo'});
  assert.match(panel.innerHTML,/name="date" value="2024-12-01"/);
  assert.doesNotMatch(editor,/lastModified/);
});

test('工作台只为发布必填项标星，存草稿可以不填名称', () => {
  const {editWork,panel} = fixture();
  const studio = {user:{id:'yuqi'}, artists:[{id:'yuqi',name:'与栖'},{id:'uu',name:'UU'}]};
  editWork(studio);
  const html = panel.innerHTML;
  assert.equal((html.match(/class="required-mark"/g) || []).length, 4);
  for (const name of ['所属纹身师','作品类型','作品名称','添加图片或视频']) {
    assert.match(html, new RegExp(name + '(?:</span>)?<span class="required-mark" aria-hidden="true">\\*</span>'));
  }
  assert.match(html, /name="title" required/);
  assert.match(html, /formnovalidate value="draft"/);
  assert.doesNotMatch(html, /name="(?:description|placement|date)"[^>]*required/);
});

test('在同一作品中混排旧图、视频和新图，保留用户修改的日期，静态封面不超过 640 像素', async () => {
  const {selection,attachMedia,frames,released} = fixture();
  const originals = [{image:'old-a'},{image:'old-b'}];
  const files = [new File(['clip'],'clip.mp4',{type:'video/mp4'}), new File(['jpg'],'still.jpg',{type:'image/jpeg'})];
  const [video, photo] = selection(files, originals);
  video.image = 'blob:clip';
  const form = new FormData();
  form.set('date','2025-03-16');
  await attachMedia(form,[video, {old:1}, photo],originals,{id:'work',mediaVersion:'v7'});
  assert.equal(form.get('date'),'2025-03-16');
  assert.equal(form.get('mediaVersion'),'v7');
  assert.equal(form.get('mediaOrder'),'["new:0","old:1","new:1"]');
  assert.equal(await form.get('file0').text(),'clip');
  assert.equal(await form.get('thumb0').text(),'still frame');
  assert.equal(form.get('thumb0').type,'image/jpeg');
  assert.deepEqual(frames,[['blob:clip',360,640]]);
  assert.deepEqual(released,['blob:clip']);
  assert.equal(await form.get('file1').text(),'jpg');
  assert.equal(form.has('thumb1'),false);
  assert.equal(form.has('file2'),false);
});

test('仅编辑文字不会替换旧图，调整顺序无需重传，不能清空全部文件', async () => {
  const {attachMedia} = fixture();
  const original = [{old:0},{old:1}], work = {id:'work',mediaVersion:3};
  const data = new FormData();
  await attachMedia(data,original,original,work);
  assert.deepEqual([...data],[]);
  await attachMedia(data,original.slice().reverse(),original,work);
  assert.deepEqual(Object.fromEntries(data),{mediaOrder:'["old:1","old:0"]',mediaVersion:'3'});
  await assert.rejects(attachMedia(data,[],original,work), /图片或视频/);
});

test('限制同一作品最多 9 项、单个 20 MB、新增 22 MB，无效视频终止提交', async () => {
  const {selection,attachMedia,released} = fixture({unreadable:true});
  const clip = new File(['clip'],'demo.webm',{type:'video/webm'});
  assert.throws(()=>selection([clip], Array(9)), /9/);
  const large = {name:'large.jpg',type:'image/jpeg',size:20*1024**2};
  assert.throws(()=>selection([{...large,size:large.size+1}],[]), /20 MB/);
  assert.throws(()=>selection([large],[{file:large}]), /22 MB/);
  assert.throws(()=>selection([new File(['clip'],'clip.mov',{type:'video/quicktime'})],[]), /MP4/);
  const [video] = selection([clip],[]);
  video.image = 'blob:broken';
  await assert.rejects(attachMedia(new FormData(),[video],[],{}), /无法读取视频/);
  assert.deepEqual(released,['blob:broken']);
});
