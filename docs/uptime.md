# Uptime plan for stderr.guru (STD-29)

Status: proposal plus code changes on branch
`jordandlowell/std-29-five-nines-uptime-plan-for-stderrguru`, based on STD-5.
Facts checked 2026-12-07. Nothing in this document has been deployed. No DNS,
Cloudflare or monitoring-vendor settings have been changed.

## TL;DR

- Five nines (99.999%) allows about **5.26 minutes of downtime per year**,
  or about **26 seconds per month**.
- On the Cloudflare **Free** plan, no one can *guarantee* five nines. Free
  and Pro have **no uptime SLA**.
- What we *can* do is take our own failure modes out of the request path, so
  the site is only as unreliable as Cloudflare's edge. This branch does that:
  - the whole site is prerendered static HTML,
  - it is served as Workers static assets with **no Worker script**,
  - there is no origin, KV, session store or image binding.
- The "proof" is an external monitor's measurements, published on a status
  page. It is not a Cloudflare SLA.

## 1. What's realistic

| Target | Downtime / year | Downtime / month (30d) |
| --- | --- | --- |
| 99.9% | ~8.77 h | ~43 min |
| 99.99% | ~52.6 min | ~4.3 min |
| 99.999% | ~5.26 min | ~26 s |

- **Cloudflare website plans** (<https://www.cloudflare.com/plans/>):
  - **Free and Pro have no uptime SLA.** stderr.guru and jordanlowell.com are
    both on Free.
  - **Business** costs $200/mo billed annually, or $250/mo billed monthly. It
    includes a **100% uptime SLA for the proxied zone/CDN**, with 1x service
    credits (<https://www.cloudflare.com/business-sla/>). Whether that SLA
    also covers Workers static-asset serving has **not been confirmed**. Ask
    Cloudflare before paying for it on that basis.
  - Enterprise/contract plans also list a 100% SLA, with higher credits.
- **The Workers SLA is Enterprise-only.** It promises 99.99% monthly uptime
  and took effect April 1, 2026
  (<https://www.cloudflare.com/workers-service-level-agreement/>). It does
  **not** apply to Free, Pro or Business website plans.
- **The practical ceiling is Cloudflare's edge.** With no origin and no Worker
  code running for normal page views, the site will track Cloudflare's own edge
  availability. On Free that is a good practical expectation, not a
  contractual guarantee. **We do not claim five nines is guaranteed on Free or
  Pro.**
- **Check interval vs error budget.** Most monitors count a failed check as
  downtime for the whole interval. With a 5-minute interval, a single failed
  check uses almost the whole yearly five-nines budget (5 of 5.26 minutes).
  A 5-minute monitor can show that you missed five nines, but it can't
  convincingly show that you hit it. To make a credible case for very high
  uptime, use:
  - checks every 1–3 minutes,
  - from several regions,
  - with retries before declaring an outage.

## 2. Architecture

### Production today (read-only Cloudflare inspection, 2026-12-07)

- **Workers:** account subdomain `jordandlowell`, Worker `portfolio`.
- **Custom domains:** `stderr.guru` and `jordanlowell.com` both point at
  service `portfolio`, production environment. Neither zone has Workers
  routes.
- **Plans:** both zones are on the Cloudflare **Free Website** plan.
- **DNS:**
  - Apex is AAAA `100::`, proxied. That is the Workers custom-domain
    placeholder, so **there is no origin server**.
  - Email records (Proton, on stderr.guru) are DNS-only.
- **Production Worker bindings:** `ASSETS`, `IMAGES` and `SESSION` (KV
  namespace `33b17551ca4d47229a7225232882eff5`).
  - The deployed script includes a Cloudflare KV session driver and an
    image-transform endpoint.
  - So requests can run Worker code, and the homepage always does (see below).
- **Billing:** the Workers `usage_model` on the script is `standard`. Account
  billing (Workers Free vs Paid) could not be read: the token has no
  `billing:read`.

### Repo before this branch (STD-5 head `12a9665`)

- **Build:** Astro 6 with `@astrojs/cloudflare` 13.x as the adapter, and
  Svelte islands. The adapter generated `dist/server/wrangler.json` with:
  - `main: entry.mjs`,
  - an `ASSETS` binding,
  - an `IMAGES` binding (including in `previews`).
- **`src/pages/index.astro` had `export const prerender = false`.**
  - The page has no request-dependent content, so this looks like a leftover
    from an early test commit.
  - The effect: **every request to `/` ran the Worker and server-rendered the
    homepage.**
  - All other pages (about, contact, playground, work, writing and their
    detail pages) were already prerendered.
- **Sessions:** STD-5 set the session driver to `memory` so the adapter would
  stop injecting a `SESSION` KV binding that broke preview deploys. No code
  uses `Astro.session`.
- **Not used anywhere:** middleware, `astro:assets` / `<Image>`, API
  endpoints, and `cloudflare:*` imports.
- **Headers:** the only `_headers` rule was the adapter-injected
  `/_astro/*` immutable cache rule.
- **No custom 404.** Unknown paths fell through to the Worker.
- **No health endpoint and no CI.**
- **Already present:** sitemap (`@astrojs/sitemap`) and `public/robots.txt`.

### Target, implemented on this branch

| Concern | Change |
| --- | --- |
| Rendering | Adapter removed (`@astrojs/cloudflare` dropped from `package.json`), `output: 'static'`, `prerender = false` removed from the homepage. All 10 routes, including `/` and `/404.html`, are prerendered into `dist/`. |
| Serving | `wrangler.jsonc` is an **assets-only Worker**: `assets.directory: ./dist`, **no `main`**. Cloudflare serves files directly. Per Cloudflare's docs, "Requests to static assets are free and unlimited" (<https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/>). |
| Bindings | None. No `SESSION`/KV, no `IMAGES`, no `ASSETS` binding (nothing to bind it to). The STD-5 memory-session setting was dropped because sessions no longer exist: without an adapter there is no session driver and no injected KV binding. |
| 404s | `src/pages/404.astro` uses the site layout and is marked `noindex`. `assets.not_found_handling: "404-page"` serves it with a real `404 Not Found` status, without invoking a Worker (<https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/>). |
| Trailing slashes | `html_handling: "auto-trailing-slash"` (the default, now explicit). `/about` returns **307** to `/about/`, which is the same behavior as before. Point monitors at URLs that return 200 directly (`/`, `/health`, `/status.json`). |
| Cache headers | `public/_headers`:<br>• HTML and other files: `public, max-age=0, must-revalidate`, so a deploy is visible immediately.<br>• `/_astro/*` (content-hashed): `public, max-age=31536000, immutable`.<br>• `/health` and `/status.json`: `no-store`.<br>• All responses: `X-Content-Type-Options: nosniff`.<br>Later rules use `! Cache-Control` to detach the default first; otherwise Cloudflare comma-joins duplicate headers (<https://developers.cloudflare.com/workers/static-assets/headers/>). |
| Health | Two static files, with no handler code:<br>• `public/health` returns `ok` as `text/plain`.<br>• `public/status.json` returns `{"status":"ok"}`.<br>Both are `no-store`. |
| CI | `.github/workflows/build.yml` runs on `pull_request` and `push` with bun: `bun install --frozen-lockfile`, then `bun run build`. It also fails if a Worker entry (`_worker.js`, `dist/server`, or a real `"main"` key in `wrangler.jsonc`) comes back, or if the 404/health files go missing. |

**Verified locally:** `bun run build`, then `wrangler dev` serving the
assets-only config:

- `/`, `/about/`, `/work/soc2-consulting/`, `/health` and `/status.json`
  return 200 with the headers above.
- `/_astro/*.css` is immutable.
- `/does-not-exist` returns 404 with the custom page.

**What still invokes a Worker:** nothing for normal GETs. With no `main`
there is no script to run. Cloudflare still runs its own static-asset routing
at the edge, but that is not our code, has no bindings, and does not depend on
an origin.

**Rollout notes (for whoever deploys; not done in this task):**

- The first production deploy from this config replaces the current script
  with an assets-only Worker. The `IMAGES` and `SESSION` bindings go away.
  Nothing in the site uses them.
- The KV namespace `33b17551…` is left alone. It can be deleted later once
  nothing references it.
- Check the Workers Builds **preview URL** for this branch before merging:
  - `/`, `/health` and `/status.json` return 200,
  - a random path returns the 404 page,
  - response headers match the table.
- **Known preview limitation** (seen on this branch's preview, 2026-12-07):
  - On the PR preview hostname, a random path returns HTTP 404 with
    Cloudflare's 9-byte `Not found` body instead of the custom `404.html`.
    `/404` itself serves the custom page.
  - This matches a reported Workers Builds preview bug
    (<https://community.cloudflare.com/t/workers-preview-serves-a-9-byte-not-found-for-an-unmatched-path-instead-of-the-as/962849>,
    Sep 2026). The same `not_found_handling: "404-page"` config reportedly
    works on production and on the plain workers.dev host.
  - Don't add a Worker script to work around it. Confirm the custom 404 on
    production after an approved deploy.
  - The status code is still a real 404, so monitors are unaffected.
- Confirm the Workers Builds deploy command is a plain `wrangler deploy` (or
  `versions upload` for previews). It reads `wrangler.jsonc` directly now; no
  adapter-generated config is involved.
- Worker invocation logs and observability will go nearly silent after the
  switch. That is expected.

**Out of scope:** STD-6 (301 `jordanlowell.com` → `stderr.guru`) is a separate
proposal and is not part of this change. Both custom domains keep serving the
same assets.

## 3. Monitoring (proposal only — nobody has signed up)

Free tiers, from the vendors' official pages on 2026-12-07:

| | UptimeRobot | Better Stack | Checkly | Cloudflare Health Checks |
| --- | --- | --- | --- | --- |
| Free monitors | 50 | 10 monitors + 10 heartbeats | 10 uptime monitors | **Not on Free** (Pro 10, Business 50, Ent 1,000) |
| Free interval | 5 min | 3 min | 2 min | n/a |
| Multi-region | Re-checks a failure up to 3× from other data centers in the same region (different provider) before alerting, on every plan. Picking regions per monitor (up to 4: NA/EU/Asia/AU) is paid. | Multi-location checks | 6 public locations, max 3 per check, single retry | n/a |
| Free status page | 1 basic page. Custom domain needs Solo+ (from $9/mo annual, $10 monthly: 10 monitors at 60 s, 3 status pages, own domain). | 1 status page, **custom domain via CNAME included** | Yes (20 services, 250 subscribers). Custom domain needs Communicate Starter, from $9/mo annual. | n/a |
| Alerts | 5 integrations | Slack and email | Email, Slack, webhooks | n/a |
| Next paid step | Solo $9/mo annual | Responder license $29/mo annual ($34 monthly); extra public status page $12/mo annual ($15 monthly) | Starter $24/mo annual: 50 monitors, 1-min checks, 6 locations | Upgrade the zone plan |
| Notes | Allowed for personal and commercial use, no card needed | Free tier is for personal projects | Also 10k API and 1k browser check runs per month | Built to monitor **origin servers**. This site has no origin. |

Sources:

- UptimeRobot: <https://uptimerobot.com/pricing>
- Better Stack:
  - <https://betterstack.com/uptime>
  - <https://betterstack.com/pricing>
  - <https://betterstack.com/status-page>
- Checkly: <https://www.checklyhq.com/pricing/>
- Cloudflare Health Checks: <https://developers.cloudflare.com/health-checks/>

**Recommendation:**

- **Default: Better Stack.** It gives a free public status page on
  `status.stderr.guru` via CNAME, 3-minute checks, and Slack and email alerts.
  It is the best fit for "publish the proof".
- **Checkly**, if Jordan wants faster checks: 2-minute, multi-region, with a
  retry. Its free status page lives on a Checkly-hosted URL; a custom domain
  costs $9/mo.
- **UptimeRobot**, if the most free monitors matters more. Its 5-minute
  granularity is weak for proving five nines (see section 1).
- **Not Cloudflare Health Checks** for this setup. They aren't available on
  Free, and they are designed for origins, which this site doesn't have.

Jordan has to sign up himself. This document is only a proposal.

**Suggested monitors**, whichever vendor he picks:

1. `GET https://stderr.guru/`, expecting 200. Optionally a keyword check for a
   stable string such as `Jordan Lowell`.
2. `GET https://stderr.guru/status.json`, expecting 200 and a body containing
   `"status":"ok"`. Use `/health` instead if the tool can't do keyword checks
   on JSON. Use `/health` exactly, with **no trailing slash**: `/health/` is
   a 404.
3. Optionally `GET https://jordanlowell.com/`, expecting 200 (or 301 once
   STD-6 lands).

For each: HTTPS only, the shortest interval the plan allows, as many regions
as the plan allows, and retries before alerting. Alert on any non-200.

## 4. Public status page (DNS proposal only — no changes made)

- **Proposal:** a `status.stderr.guru` CNAME pointing at the chosen vendor's
  status-page target.
  - The exact target hostname comes from the vendor's dashboard after signup.
  - It is deliberately not written here, because it doesn't exist yet.
- **Proxy setting:**
  - Apex/www are proxied (orange cloud) to the Worker today.
  - Status-page vendors usually ask for a **DNS-only (grey cloud)** CNAME so
    they can issue their own TLS certificate.
  - Follow the vendor's instructions when setting it up.
- **Approval:** Jordan approves and creates the record himself, after signup.

## 5. How to prove it

- **The record is the monitor's own figures.** Use the external monitor's
  monthly and yearly uptime percentages, published on the public status page.
- **What to check:** monitor `/` and `/status.json` (or `/health`)
  - over HTTPS,
  - from multiple regions,
  - alerting on non-200.
- **Be explicit about what the proof is.** It is the monitor's measurements,
  limited by its check interval. It is **not** a Cloudflare SLA; Free has
  none.
- **Optional later:** an uptime badge on the site once a monitor account
  exists. That is not part of this change.

## 6. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Cloudflare edge or control-plane outage | **Accept it.** A static, asset-only site still goes down if Cloudflare does. If a contractual SLA is required, the options are:<br>• **Business** ($200/mo annual) adds a 100% SLA for the proxied zone/CDN with 1x credits (<https://www.cloudflare.com/plans/>, <https://www.cloudflare.com/business-sla/>). Whether it covers Workers static-asset serving must be confirmed with Cloudflare first.<br>• The **Workers 99.99% SLA** is Enterprise-only. |
| DNS or registrar problems: domain expiry, a nameserver change, a locked-out account | Set calendar reminders for domain renewal and for checking account-recovery details. Keep registrar lock on. The registrar for each domain isn't recorded in the repo, so write it down somewhere Jordan controls. |
| Certificate issues | Universal SSL covers the proxied zones. Monitor over HTTPS. Several vendors offer certificate-expiry and domain-expiry alerts, often on paid tiers. |
| Deploy mistakes: bad build, wrong wrangler binding, broken `_headers` | CI build plus static-output guard (`.github/workflows/build.yml`). Check the Workers Builds preview URL before production. No merge without review. Roll back with Cloudflare Workers versions / previous deployment. Never deploy production from an ad-hoc task. |
| Workers Free daily request cap: 100,000/day, then **Error 1027** (<https://developers.cloudflare.com/workers/platform/limits/>) | Only matters when Worker code runs. Today, at least every `/` request runs the script. After this change, normal GETs are static-asset requests, which Cloudflare documents as free and unlimited. We couldn't confirm whether the account is on Workers Free or Paid (no `billing:read`), which is another reason to stay assets-only. |
| Accidental regression to SSR, KV or sessions: someone re-adds an adapter, `prerender = false`, or a binding | The CI guard fails on `_worker.js`, `dist/server` or `"main"`. Comments in `astro.config.mjs` and `wrangler.jsonc` point here. Keep bindings out of `wrangler.jsonc` unless something truly needs them. |
| `_headers` limits (100 rules, 2,000 chars per line) | There are 4 rules today. |

## 7. What Jordan needs to decide

1. **Pick a monitor.** The recommended default is Better Stack. The
   alternatives are Checkly (faster checks) or UptimeRobot (more monitors,
   5-minute checks).
2. **Sign up himself** and create the monitors listed in section 3.
3. **Approve the DNS record (later).** That means approving and creating the
   `status.stderr.guru` CNAME using the target the vendor provides.
4. **Decide whether a contractual SLA matters.**
   - If it does: first ask Cloudflare whether the Business plan's 100%
     zone/CDN SLA ($200/mo billed annually) covers a Workers static-assets
     site. If it doesn't, the only Workers SLA is Enterprise (99.99%).
   - If not: accept "best effort on Cloudflare's edge, measured by an
     external monitor".
