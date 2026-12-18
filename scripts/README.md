# 更新作品缩略图

网站直接发布静态文件。生成缩略图只在维护网站的电脑上运行，需要 Node.js 20.9 或更高版本。

首次克隆仓库后，在根目录执行以下命令。若仓库已有自定义 Git 钩子，请将 `.githooks/pre-commit` 的步骤合并到已有钩子中。

```sh
npm ci
git config --local core.hooksPath .githooks
```

把原图放在 `images/` 下，复制所属分类页和 `portfolio.html` 中的 `<a class="piece">` 作品卡片。更新原图链接、作品名、描述和 `alt`。原图也可以同名替换。只放文件不会自动在网页上新增作品。

提交原图与页面时，钩子会从已暂存的原图生成最多三种宽度的 WebP 文件，更新卡片中的预览地址和宽高，并一起提交。未暂存的页面修改不会自动提交。GitHub 网页端直接编辑不会运行本地钩子。

需要在提交前本地预览时，执行 `npm run thumbnails`。原图保持不变。
