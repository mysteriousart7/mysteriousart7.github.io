'use strict';

// One-time import of the December 2026 catalog. Preview without --apply.
// Use the original local files, never the timestamps of a fresh git checkout.
const { statSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const sharp = require('sharp');
const { createClient } = require('@supabase/supabase-js');
const { seed } = require('../_studio/public.cjs');
const { configuration } = require('../_studio/init-cloud-admin.cjs');
const root = join(__dirname, '..');

class ImportError extends Error {}
function check(ok, message) {
  if (!ok) throw new ImportError(message);
}
function birthDate(file) {
  const format = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'});
  return format.format(statSync(join(root, file)).birthtime);
}

function originals() {
  const photos = [
    {id:'83ba5c7c-46bc-4f52-b610-cfb34f0f8108', title:'朱鱼入澜', width:3477, height:4346, file:'DSJ_9058_09.png', date:'2026-07-06'},
    {id:'e1e63c98-baae-45a4-a2ce-f0e24d1c84e4', title:'一肩春色', width:3712, height:4640, file:'DSC_7017_11.png', date:'2026-01-18'}
  ].map(p => ({...p, artistId:'yuqi', kind:'photo', image:'/images/yuqi/photos/' + p.file}));
  const works = [...seed().works.filter(w => w.artistId === 'zhimo'), ...photos];
  check(works.length === 16, '作品清单已改变。');
  for (const w of works) {
    check(birthDate(w.image) === w.date, w.title + ' 的本地创建日期已改变，请使用最初的文件。');
  }
  return new Map(works.map(w => [w.id,w]));
}

async function run(db, apply) {
  const expected = originals();
  const profiles = seed().artists.filter(a => ['uu','muheng','yuqi'].includes(a.id));
  const [images, artists] = await Promise.all([
    db.from('studio_works').select('id,artist_id,kind,status,content,version').in('id', [...expected.keys()]),
    db.from('studio_artists').select('id,name,active,profile,version').in('id', profiles.map(a => a.id))
  ]);
  check(!images.error && images.data?.length === expected.size && !artists.error &&
    artists.data?.length === 3, '线上目录不完整，请检查项目和授权。');
  const changes = [];
  for (const row of images.data) {
    const w = expected.get(row.id);
    check(w && w.artistId === row.artist_id && w.kind === row.kind && row.status === 'published' &&
      w.title === row.content.title && w.width === row.content.width && w.height === row.content.height &&
      (w.artistId === 'yuqi' ? row.content.consent === true : row.content.image === w.image),
      '作品信息或授权已变更，请重新核对。');
    check(!row.content.date || row.content.date === w.date, w.title + ' 已有其他日期，不会覆盖。');
    if (!row.content.date) changes.push({row, date:w.date});
  }
  const bucket = db.storage.from('studio-media');
  const portrait = await sharp(join(root,'images/yuqi/portrait.png')).autoOrient()
    .resize(800,800,{fit:'inside',withoutEnlargement:true}).webp({quality:78,effort:5}).toBuffer();
  check(portrait.length < 64000, '头像压缩结果异常。');
  const edits = [];
  for (const row of artists.data) {
    const target = profiles.find(a=>a.id===row.id);
    check(row.active && target?.name === row.name && target.bio && (!row.profile.bio || row.profile.bio === target.bio),
      '已有个人简介或档案发生变化，不会覆盖。');
    const profile = {...row.profile, bio:target.bio};
    let upload;
    if (row.id === 'yuqi') {
      const current = row.profile.avatar?.match(/^storage:([a-f0-9-]{36}\/avatar\.(?:jpg|webp))$/)?.[1];
      check(current, '当前头像路径已变化。');
      const old = await bucket.download(current);
      check(!old.error && old.data, '无法核对原头像。');
      const bytes = Buffer.from(await old.data.arrayBuffer());
      if (!bytes.equals(portrait)) {
        const meta = await sharp(bytes).metadata();
        check(meta.width === 1000 && meta.height === 1000 && meta.format === 'jpeg' && bytes.length === 274826,
          '线上头像已变化，不会替换。');
        upload = randomUUID() + '/avatar.webp';
        profile.avatar = 'storage:' + upload;
        console.log('与栖头像', bytes.length, '→', portrait.length, 'bytes');
      }
    }
    if (upload || row.profile.bio !== target.bio) edits.push({row,profile,upload});
  }
  console.log('待更新日期', changes.length, '待更新档案', edits.length);
  if (!apply) return console.log('仅预览，未写入。');
  for (const {row,profile,upload} of edits) {
    if (upload) {
      const result = await bucket.upload(upload, portrait, {contentType:'image/webp', upsert:false});
      check(!result.error, '头像上传失败，原头像未删除。');
    }
    const result = await db.from('studio_artists').update({profile,version:row.version+1})
      .eq('id',row.id).eq('version',row.version).eq('active',true).select('id').maybeSingle();
    check(!result.error && result.data?.id === row.id, '个人档案发生变化，请重新核对。');
  }
  for (const {row,date} of changes) {
    const result = await db.from('studio_works').update({content:{...row.content,date},version:row.version+1})
      .eq('id',row.id).eq('version',row.version).eq('status','published').select('id').maybeSingle();
    check(!result.error && result.data?.id === row.id, '作品已变化，请重新预览。');
  }
  console.log('作品日期与档案均已就绪。');
}

async function main() {
  const args = process.argv.slice(2);
  check(!args.length || (args.length === 1 && args[0] === '--apply'), '仅支持 --apply。');
  const {url,key} = configuration(process.env);
  await run(createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}), args.length === 1);
}
if (require.main === module) main().catch(error => {
  console.error(error instanceof ImportError ? error.message : '操作未完成，请核对本机文件、项目配置和网络。');
  process.exitCode = 1;
});
module.exports = {originals, run};
