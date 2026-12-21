'use strict';

// main is the GitHub Pages publishing branch. Keep its history and the current
// source checkout intact, and use only a freshly built public directory.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
const publish = process.argv[2] === '--publish';
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const source = git('rev-parse','--short','HEAD');
const base = git('rev-parse','refs/remotes/origin/main');
if (git('rev-parse','--abbrev-ref','HEAD') === 'main') throw Error('请从源码分支构建网站。');
if (!/^https:\/\/github\.com\/mysteriousart7\/mysteriousart7\.github\.io(?:\.git)?$/.test(git('remote','get-url','--push','origin'))) {
  throw Error('GitHub Pages 仓库地址不匹配。');
}
if (publish) {
  git('diff','--quiet','HEAD','--');
  if (git('ls-remote','--heads','origin','main').split(/\s/)[0] !== base) {
    throw Error('main 有其他更新，请先拉取并检查差异。');
  }
}
execFileSync(process.execPath,['--env-file=.env.local','scripts/build-site.cjs','--live'],{cwd:root,stdio:'inherit'});
if (fs.readFileSync(path.join(out,'CNAME'),'utf8').trim() !== 'ma-tattoo.com') throw Error('发布域名错误。');
const files = fs.readdirSync(out, {recursive:true}).filter(file => {
  const stat = fs.lstatSync(path.join(out,file));
  if (stat.isSymbolicLink()) throw Error('构建目录不能包含符号链接。');
  return stat.isFile() && file !== '.ma-tattoo-build';
});
for (const file of files) {
  if (!/^(?:CNAME|\.nojekyll|robots\.txt|sitemap\.xml|(?:admin\/)?[a-z]+\.(?:html|js|css)|(?:assets|images)\/[\w./-]+\.(?:webp|jpeg|jpg|png|svg))$/.test(file)) {
    throw Error('未识别的发布文件 ' + file);
  }
  if (/\.(?:js|html|css)$/.test(file) && /sb_secret_|SUPABASE_SECRET_KEY|SUPABASE_DB_PASSWORD|postgresql:\/\//i.test(fs.readFileSync(path.join(out,file),'utf8'))) {
    throw Error('检测到敏感配置，停止发布。');
  }
}
for (const file of ['index.html','admin/index.html','admin/app.js','catalog.js','.nojekyll','CNAME']) {
  if (!files.includes(file)) throw Error('缺少 ' + file);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'ma-pages-'));
try {
  const env = {...process.env, GIT_INDEX_FILE:path.join(temp,'index'),
    GIT_DIR:path.resolve(root, git('rev-parse','--git-dir')), GIT_WORK_TREE:out};
  const stage = (...args) => execFileSync('git',args,{cwd:out,env,encoding:'utf8'}).trim();
  stage('read-tree','--empty');
  stage('add','--force','--',...files);
  const tree = stage('write-tree');
  console.log('公开文件数',files.length,'源码',source,'发布树',tree);
  console.log(git('diff','--shortstat',base,tree));
  if (git('rev-parse',base+'^{tree}') === tree) console.log('正式分支内容已一致。');
  else if (publish) {
    const commit = git('commit-tree',tree,'-p',base,'-m','Publish ma-tattoo.com from '+source);
    git('push','origin',commit+':refs/heads/main');
    console.log('GitHub Pages 发布提交',commit);
  }
} finally {
  fs.rmSync(temp,{recursive:true,force:true});
}
