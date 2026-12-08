# Hosting

stderr.guru is a fully static site served as
[Cloudflare Workers static assets](https://developers.cloudflare.com/workers/static-assets/).
No Worker script runs for normal page views. There is also no origin server,
KV store, session store or image binding.

## How it's set up

- **Every page is prerendered.**
  - `astro.config.mjs` uses `output: 'static'` with no adapter.
    `@astrojs/cloudflare` was removed.
  - No page sets `prerender = false`. The homepage used to set it, which made
    every visit to `/` run Worker code even though the page has nothing
    request-specific.
  - `bun run build` writes plain HTML and assets to `dist/`.
- **The Worker is assets-only.**
  - `wrangler.jsonc` has no `main` and no bindings.
  - Cloudflare serves `dist/` directly, so there is no script to invoke.
  - [Static-asset requests are free and unlimited](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
- **Unknown paths get the custom 404.**
  - `src/pages/404.astro` builds to `dist/404.html`.
  - `assets.not_found_handling: "404-page"` serves it with a `404` status.
- **Trailing slashes:** `html_handling: "auto-trailing-slash"`. `/about`
  redirects (307) to `/about/`.
- **Caching** is set in `public/_headers`
  ([format](https://developers.cloudflare.com/workers/static-assets/headers/)):
  - HTML and other files: `public, max-age=0, must-revalidate`, so a deploy
    shows up immediately.
  - `/_astro/*` files have content hashes in their names, so they get
    `public, max-age=31536000, immutable`.
  - The `/_astro/*` rule uses `! Cache-Control` to drop the default first.
    Without it, Cloudflare would comma-join the two values.
- **CI** (`.github/workflows/build.yml`) runs `bun run build` on every push
  and pull request. It fails if any of these happens:
  - `dist/index.html`, `dist/404.html` or `dist/_headers` is missing;
  - `_worker.js` or `dist/server` appears;
  - a real `"main"` key appears in `wrangler.jsonc`.

Before adding an adapter, on-demand routes, sessions or bindings, keep in mind
that any of them puts Worker code back on the request path.

## Known preview limitation

On the Workers Builds **PR preview** hostname, unknown paths return a `404`
status but with Cloudflare's 9-byte `Not found` body, not the custom
`404.html`. `/404` itself serves the custom page.

This matches a reported preview issue:
<https://community.cloudflare.com/t/workers-preview-serves-a-9-byte-not-found-for-an-unmatched-path-instead-of-the-as/962849>.

- Don't add a Worker script to work around it.
- Confirm the custom 404 on production after an approved deploy.
