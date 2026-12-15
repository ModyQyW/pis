# 文档站维护

[English](docs-site.md) | 简体中文

用户文档由 `docs-user/` 通过 Rspress 生成，部署到 Cloudflare Pages，地址是：

```text
https://pis.modyqyw.top
```

开发文档不进入文档站。站点使用根路径 `/`，不需要 Go 和 pi，也不提交 `docs-user-build/`。

## 本地构建和预览

```sh
bun install --frozen-lockfile
bun run docs:build
bun run docs:preview
```

打开终端显示的地址。检查首页、指南和参考页面、两种语言、语言切换、搜索、明暗 Logo、图片和代码块。检查完成后停止预览进程。

构建产物在 `docs-user-build/`，包含 `index.html`、`404.html`、`sitemap.xml`、`icon.png` 和 `icon-dark.png`。

## 部署到 Cloudflare Pages

Cloudflare Pages 项目连接 `ModyQyW/pis`。每次推送到 `main` 都会重新构建站点。

| 设置 | 值 |
|---|---|
| Framework preset | `None` |
| Root directory | `/` |
| Build command | `bun install --frozen-lockfile && bun run docs:build` |
| Build output directory | `docs-user-build` |

环境变量：

```text
BUN_VERSION=1.4.5
VP_GIT_HOOKS=0
SKIP_DEPENDENCY_INSTALL=1
```

`BUN_VERSION` 固定 Bun 版本，`VP_GIT_HOOKS=0` 阻止 `prepare` 安装 Git 钩子，`SKIP_DEPENDENCY_INSTALL=1` 阻止平台再次安装依赖。

手动上传时，在本地构建，打开 Cloudflare Dashboard 的 Workers & Pages，选择 PiS 项目，选择 Create deployment，再上传 `docs-user-build/`。同一次部署不要同时使用手动上传和 Git 集成。

也可以用 Wrangler 上传，先运行 `bunx wrangler login`：

```sh
bunx wrangler@latest pages deploy docs-user-build --project-name <project-name>
```

域名和 HTTPS 在 Cloudflare 控制台中设置。`rspress.config.ts` 中的 `siteOrigin` 为 sitemap 设置生产域名。不要手动修改构建产物。

## 上线验证

检查这些 URL：

```sh
for path in / /guide/install /guide/interface /zh/guide/install /reference/data /icon.png /icon-dark.png /sitemap.xml; do
  curl -fsS -o /dev/null "https://pis.modyqyw.top${path}" || exit 1
done
```

再人工检查：

- `/zh/guide/install` 显示中文文本。
- 不存在的路径显示 `404.html`。
- 切换主题时 Logo 跟随变化。
- 代码块、图片、搜索和两种语言都正常。
- `sitemap.xml` 列出 `https://pis.modyqyw.top` 的 URL。

## 更新文档

1. 运行 `bun run format`。
2. 运行 `bun run check`。
3. 运行 `bun run docs:build`。
4. 预览并检查两种语言。
5. 推送 `main`，等待 Cloudflare Pages 部署。
6. 执行上线验证。

手动上传时，构建并上传新的 `docs-user-build/`，然后执行上线验证。Cloudflare Pages 保留部署历史；需要回滚时选择上一个成功部署。

## 限制

- 只部署到 Cloudflare Pages 的 `https://pis.modyqyw.top`。
- 不配置第二域名和 canonical URL。
- 本文不覆盖访问控制、服务端函数、重定向和动态内容。
- 内容规则见[开发文档规则](README.zh.md#文档规则)。

## 相关文档

- [本地开发](./development.zh.md)
- [构建、签名与发布](./release.zh.md)
- [用户指南](../docs-user/zh/index.md)
