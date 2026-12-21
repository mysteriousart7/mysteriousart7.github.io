# 云端工作台

项目 web 的标识为 `dpnehieoqdnxeaqdmrqp`。本项目直接管理远端迁移，不需要在本机启动 Docker。CLI 的项目关联状态和环境文件均不提交。

## 配置与验证

1. 安装依赖后，在项目根目录运行 `npx supabase login` 和 `npx supabase link --project-ref dpnehieoqdnxeaqdmrqp`。首次打开 Supabase MCP 时也需要在浏览器登录。
2. 新电脑上仅在 `.env.local` 不存在时，按 `.env.example` 的变量名创建该文件，填写项目 URL 和 publishable key。网页构建只会打包这两个公开值。
3. 连接验证后已通过迁移删除临时测试表。运行 `npm run check:cloud` 可检查线上公开目录。
4. 新数据库改动用 `npx supabase migration new <name>` 生成版本文件。先用 `npx supabase db push --yes --remote --dry-run` 和 `npx supabase config diff` 预览。确认目标项目和范围并取得发布授权，再执行 `npx supabase db push --yes --remote`、`npx supabase config push --yes` 和 `npx supabase functions deploy --yes`。没有 Docker 时可在函数部署命令追加 `--use-api`。

工作台三张业务表都启用行级安全，浏览器没有直接读写权限。私有图片桶 `studio-media` 在配置中声明，迁移负责在远端创建。匿名访客可读 `studio/public`，也可提交登录请求。受保护的请求由 Edge Function 向 Auth 验证令牌，再检查账号、角色、启用状态和作品归属。服务端的管理密钥绝不进入前端。图片链接有效期为一小时，过期后可以刷新页面。

## 作品和头像

正式发布时，构建脚本从 `studio/gallery` 读取当前公开作品和纹身师，预先生成公开页面和按纹身师筛选所需的数据。每次打开页面时都会在后台检查更新。当前标签页会保留最近五分钟的公开清单。后台新发作品无需重新构建即可在接口返回后显示。如果要让首次访问者在等待接口时也能看到新作品，可重新发布前端。

云端图片留在私有图片库中。页面只保存按作品或纹身师编号访问的链接。每次从服务端读取时都会核对发布状态、账号启用状态及图片版本，图片可在浏览器中缓存五分钟。作品卡片只用缩略图，点开后才加载原图。登录工作台继续使用原有的临时签名链接。

## 首页封面

工作台上传或替换纹身实拍时，同时生成手机版和桌面版封面，保存在原图所属的私有目录。旧版上传没有独立封面时使用缩略图。公开接口 `studio/covers` 只列出启用纹身师的已发布实拍，按作品编号读取云端封面时再次检查发布状态。浏览器可以缓存封面五分钟。作品集仍用原先的缩略图和临时原图链接。

首页发布时只读取之墨的已发布实拍，嵌入作品说明和封面地址。云端图片文件和签名原图链接不会复制到 GitHub。网页打开后直接选一张封面，在后台更新清单。之墨的新实拍在清单更新后的下次选图时加入候选。离线构建只预置仓库里的实拍。

## 与栖的首次登录

待数据库和登录配置发布后，项目所有者可从 [API Keys](https://supabase.com/dashboard/project/dpnehieoqdnxeaqdmrqp/settings/api-keys) 取 Secret key，在本机 `.env.local` 的 `SUPABASE_SECRET_KEY` 填写。只在自己的终端运行 `npm run admin:init:cloud` 并按隐藏提示设置密码，完成后清空该密钥。不要把密码或密钥发到聊天中。脚本只创建与栖的 `admin` 登录账号，保留档案编号 `yuqi`，不会接管已有账号。之墨等其他账号由与栖在工作台开通。

工作台不向用户收集邮箱。Auth 内部使用用户名对应的固定邮箱别名，邮件注册与邮件找回不属于此流程。登录状态保存在当前标签页的会话中。

## 静态前端

`npm run build:cloud` 生成 `dist/`，其中包括官网、`/admin/` 和经过筛选的公开图片。可在项目根目录执行 `python3 -m http.server 3002 --bind 127.0.0.1 --directory dist`，打开 [云端版预览](http://127.0.0.1:3002/)。在此工作台保存内容会实际修改云端数据。

在源码分支运行 `node scripts/publish-pages.cjs` 可预览发布清单。正式发布前先提交并推送源码，核对远端 main，获得发布授权后执行 `node scripts/publish-pages.cjs --publish`。脚本将 `dist/` 的公开内容快进推送至 GitHub Pages 使用的 main 分支，保留原分支历史。发布开发分支本身不会改变正式网站。页面在网络故障时使用上次发布的静态内容。原本已公开并保存在 GitHub 的图片在后台下架后，旧文件和静态备份仍可能访问。如需彻底撤回，还应同步移除静态资源和页面引用并重新发布。
