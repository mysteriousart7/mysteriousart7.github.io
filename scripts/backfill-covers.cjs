'use strict';

// Preview: node --env-file=.env.local scripts/backfill-covers.cjs
// Add --apply only after reviewing the two public works and their sizes.
const sharp = require('sharp');
const { createClient } = require('@supabase/supabase-js');
const { configuration } = require('../_studio/init-cloud-admin.cjs');

const targets = new Map([
  ['朱鱼入澜', [3477, 4346]],
  ['一肩春色', [3712, 4640]]
]);
const variants = [
  ['coverSmall', 'cover-small.webp', 900, 1440, 80],
  ['cover', 'cover.webp', 1600, 2400, 83]
];
const original = /^storage:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/full\.jpg$/;

class BackfillError extends Error {}
function check(ok, message) {
  if (!ok) throw new BackfillError(message);
}

async function prepare(bucket, work) {
  const { id, content, version } = work;
  const { title, image, thumb, width, height, consent } = content;
  const folder = original.exec(image)?.[1];
  const expected = targets.get(title);
  check(work.artist_id === 'yuqi' && work.kind === 'photo' && work.status === 'published' &&
    consent === true && expected && width === expected[0] && height === expected[1] &&
    /^[a-f0-9-]{36}$/.test(id) && Number.isInteger(version) && version > 0 &&
    folder && thumb === 'storage:' + folder + '/thumb.jpg', '作品信息或展示授权有变化，已停止。');
  const { data: file, error } = await bucket.download(folder + '/full.jpg');
  check(!error && file?.size && file.size <= 20 * 1024 * 1024, '无法读取已发布的原图。');
  const source = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 60_000_000 });
  const meta = await source.metadata();
  check(meta.format === 'jpeg' && meta.autoOrient.width === width && meta.autoOrient.height === height,
    '原图格式或尺寸有变化，已停止。');

  const covers = [];
  for (const [field, name, w, h, quality] of variants) {
    const path = folder + '/' + name;
    const ref = 'storage:' + path;
    check(!content[field] || content[field] === ref, '已有其他封面，未覆盖。');
    const { data, info } = await source.clone().autoOrient()
      .resize({ width: w, height: h, fit: 'inside', withoutEnlargement: true })
      .webp({ quality, effort: 5 }).toBuffer({ resolveWithObject: true });
    check(info.size <= 1024 * 1024, '封面超过 1 MiB，已停止。');
    covers.push({ field, path, ref, data, info });
  }
  console.log(JSON.stringify({ id, title, width, height, bytes: file.size,
    ...Object.fromEntries(covers.map(({ field, info }) =>
      [field, { width: info.width, height: info.height, bytes: info.size }])) }));
  return { work, covers };
}

async function save(db, bucket, { work, covers }) {
  const content = { ...work.content };
  for (const { field, path, ref, data } of covers) {
    // An earlier attempt may have uploaded an object but not committed its
    // reference. Never overwrite or delete anything on a conflicting write.
    const { error } = await bucket.upload(path, data, { contentType: 'image/webp', upsert: false });
    if (error) {
      const current = await bucket.download(path);
      check(!current.error && current.data && Buffer.from(await current.data.arrayBuffer()).equals(data),
        '封面上传失败或同名文件内容不同，未覆盖。');
    }
    content[field] = ref;
  }
  if (covers.every(({ field, ref }) => work.content[field] === ref)) return;
  const result = await db.from('studio_works').update({ content, version: work.version + 1 })
    .eq('id', work.id).eq('version', work.version).eq('artist_id', 'yuqi')
    .eq('kind', 'photo').eq('status', 'published').eq('content->>image', work.content.image)
    .eq('content->>consent', 'true').select('id').maybeSingle();
  check(!result.error && result.data?.id === work.id, '作品已变更或保存失败，请重新预览。');
}

async function backfill(db, apply = false) {
  const artist = await db.from('studio_artists').select('id,name,active').eq('id', 'yuqi').single();
  check(!artist.error && artist.data?.active && artist.data.name === '与栖', '未找到启用的与栖档案。');
  const { data, error } = await db.from('studio_works').select('id,artist_id,kind,status,content,version')
    .eq('artist_id', 'yuqi').eq('kind', 'photo').eq('status', 'published')
    .in('content->>title', [...targets.keys()]);
  check(!error && data?.length === targets.size &&
    new Set(data.map(w => w.content.title)).size === targets.size &&
    new Set(data.map(w => w.content.image)).size === targets.size, '未找到两件唯一的目标作品。');
  const bucket = db.storage.from('studio-media');
  const plans = [];
  for (const work of data) plans.push(await prepare(bucket, work));
  if (apply) for (const plan of plans) await save(db, bucket, plan);
  console.log(apply ? '两件实拍的封面均已就绪。' : '仅预览，未上传或修改数据。');
}

async function main() {
  const args = process.argv.slice(2);
  check(!args.length || (args.length === 1 && args[0] === '--apply'), '仅支持 --apply 参数。');
  const { url, key } = configuration(process.env);
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  await backfill(db, args[0] === '--apply');
}

if (require.main === module) main().catch(error => {
  // SDK exceptions can contain signed URLs. Only show locally authored messages.
  console.error(error instanceof BackfillError ? error.message : '封面处理失败，请核对本机项目配置和网络。');
  process.exitCode = 1;
});

module.exports = { backfill };
