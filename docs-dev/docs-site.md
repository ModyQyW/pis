# Documentation site

[English](docs-site.md) | [简体中文](docs-site.zh.md)

The user guide is built from `docs-user/` with Rspress and deployed to Cloudflare Pages at:

```text
https://pis.modyqyw.top
```

Developer documentation is not part of the site. The site uses the root path `/`, needs no Go or pi, and does not commit `docs-user-build/`.

## Local build and preview

```sh
bun install --frozen-lockfile
bun run docs:build
bun run docs:preview
```

Open the preview address. Check the home page, guide and reference pages, both languages, the language switcher, search, light and dark logos, images, and code blocks. Stop the preview process when done.

The build writes `docs-user-build/` with `index.html`, `404.html`, `sitemap.xml`, `icon.png`, and `icon-dark.png`.

## Deploy to Cloudflare Pages

The Cloudflare Pages project connects to `ModyQyW/pis`. Every push to `main` builds the site.

| Setting | Value |
|---|---|
| Framework preset | `None` |
| Root directory | `/` |
| Build command | `bun install --frozen-lockfile && bun run docs:build` |
| Build output directory | `docs-user-build` |

Environment variables:

```text
BUN_VERSION=1.4.5
VP_GIT_HOOKS=0
SKIP_DEPENDENCY_INSTALL=1
```

`BUN_VERSION` fixes the Bun version, `VP_GIT_HOOKS=0` stops `prepare` from installing a Git hook, and `SKIP_DEPENDENCY_INSTALL=1` stops the platform from installing dependencies again.

To deploy by hand, build locally, open Workers & Pages in the Cloudflare Dashboard, select the PiS project, select Create deployment, and upload `docs-user-build/`. Do not mix manual uploads and Git integration for the same deployment.

Alternatively, upload with Wrangler after `bunx wrangler login`:

```sh
bunx wrangler@latest pages deploy docs-user-build --project-name <project-name>
```

The domain and HTTPS are set in the Cloudflare console. `siteOrigin` in `rspress.config.ts` sets the production origin for the sitemap. Do not edit build output by hand.

## Post-deploy check

Check these URLs:

```sh
for path in / /guide/install /guide/interface /zh/guide/install /reference/data /icon.png /icon-dark.png /sitemap.xml; do
  curl -fsS -o /dev/null "https://pis.modyqyw.top${path}" || exit 1
done
```

Then check by hand:

- `/zh/guide/install` shows Chinese text.
- Unknown paths show `404.html`.
- The theme switch changes the logo.
- Code blocks, images, search, and both languages work.
- `sitemap.xml` lists `https://pis.modyqyw.top` URLs.

## Update the docs

1. Run `bun run format`.
2. Run `bun run check`.
3. Run `bun run docs:build`.
4. Preview and check both languages.
5. Push `main` and wait for Cloudflare Pages.
6. Run the post-deploy check.

For a manual upload, build, upload the new `docs-user-build/`, and run the post-deploy check. Cloudflare Pages keeps deployment history; select a previous successful deployment to roll back.

## Limits

- Deploy only to Cloudflare Pages at `https://pis.modyqyw.top`.
- Do not configure a second domain or a canonical URL.
- This page does not cover access control, server functions, redirects, or dynamic content.
- Content rules are in the [developer documentation rules](README.md#documentation-rules).

## Related

- [Local development](development.md)
- [Build, sign, and release](release.md)
- [User guide](../docs-user/en/index.md)
