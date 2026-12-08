// @ts-check
import { defineConfig } from 'astro/config';

import svelte from '@astrojs/svelte';

import sitemap from '@astrojs/sitemap';

// https://astro.build/config
//
// Fully static build (STD-29). Every route is prerendered to HTML in ./dist and
// deployed as Cloudflare Workers static assets with no Worker script (see
// wrangler.jsonc), so normal page views never invoke Worker code. There is no
// SSR adapter, no sessions, no KV and no image-transform binding. See
// docs/hosting.md before adding an adapter or on-demand routes back.
export default defineConfig({
  site: 'https://stderr.guru',
  output: 'static',
  integrations: [svelte(), sitemap()],
});
