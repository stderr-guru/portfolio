// @ts-check
import { defineConfig, sessionDrivers } from 'astro/config';

import svelte from '@astrojs/svelte';

import cloudflare from '@astrojs/cloudflare';

import sitemap from '@astrojs/sitemap';

// https://astro.build/config
export default defineConfig({
  site: 'https://stderr.guru',
  integrations: [svelte(), sitemap()],
  adapter: cloudflare(),
  // The site doesn't use Astro sessions. Without an explicit driver the
  // Cloudflare adapter defaults to a KV-backed driver and injects a SESSION
  // KV binding (with no namespace id) into `previews`, which breaks Workers
  // Builds preview deploys. The in-memory driver needs no Cloudflare resources.
  session: { driver: sessionDrivers.memory() },
});
