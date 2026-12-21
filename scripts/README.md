# 管理静态作品、缩略图与搜索信息

网站直接发布静态文件。生成缩略图只在维护网站的电脑上运行，需要 Node.js 20.9 或更高版本。

首次克隆仓库后，在根目录执行以下命令。若仓库已有自定义 Git 钩子，请将 `.githooks/pre-commit` 的步骤合并到已有钩子中。

```sh
npm ci
git config --local core.hooksPath .githooks
```

## 素材目录

| 纹身师 | 纹身实拍 | 设计稿 |
| --- | --- | --- |
| 之墨 | `images/zhimo/photos/` | `images/zhimo/designs/` |
| UU | `images/uu/photos/` | `images/uu/designs/` |
| 目恒 | `images/muheng/photos/` | `images/muheng/designs/` |
| 与栖 | `images/yuqi/photos/` | `images/yuqi/designs/` |

个人肖像放在对应纹身师目录下，例如 `images/zhimo/portrait.jpg`。原始标志、题字与常见问题页的品牌图放在 `assets/brand/`。共用的页面图标位于 `assets/`，自动生成的 WebP 文件位于 `assets/previews/`，备用题字和印章保留在 `assets/backup/`。

## 新增静态作品

把原图放在对应目录，用小写字母、数字和短横线命名。复制所属分类页和 `portfolio.html` 中的 `<a class="piece">` 作品卡片。两处须使用同一个新的 `data-work-id`，并更新原图链接、作品名、部位、纹身师署名、`aria-label` 和 `alt`。替换原图时保留该作品的编号。只放文件不会自动在网页上新增作品。

一件静态作品保留原图和一张带版本标识的 WebP 预览。实拍预览限制在 1200 × 1800 内，设计稿限制在 640 × 1800 内，保持比例且不放大小图。首页与作品集共用实拍预览，打开作品详情后再加载原图。提交时钩子从暂存的原图生成预览并同步各页。直接在 GitHub 上编辑不会运行本地钩子。

需要在提交前本地预览时，执行 `npm run thumbnails` 和 `npm run metadata`。后者也会从 `photos.html` 同步首页的随机实拍清单。原图保持不变。本地工作台在启动时读取模板，修改 HTML 后重启服务即可加载新模板。已有账号的工作台通过后台维护作品，不重复导入静态作品。

工作台上传的与栖实拍由私有图库提供。本机 images/yuqi/ 内的原始 PNG 不随网站发布。与栖的黑白肖像使用 portrait.webp，绑定对应的原照片版本。工作台日后换头像时会优先显示新照片。

## 日期和署名

静态卡片的作品名和署名分别写入 `strong` 和 `.work-artist`，部位和日期写入 `small` 和 `time`。日期属性使用 `datetime="YYYY-MM-DD"`，展示为 `YYYY.MM.DD`。两份页面里的信息要一致。工作台按作品日期倒序排列，日期相同的保留原顺序。新作品默认使用打开上传表单时设备所在地的日期。可以手动修改，添加或更换图片和视频不会覆盖已有日期。

## 搜索信息

`scripts/metadata.cjs` 为六个公开页面生成标题、描述、规范网址、分享预览与 JSON-LD。提交前的钩子会从已暂存的页面更新这些字段。动态预览只从当前访客可见的内容提取纹身师、作品与问答。新增页面时，请在生成器和 `sitemap.xml` 中一并登记。
