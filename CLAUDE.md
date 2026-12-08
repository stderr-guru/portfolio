# Portfolio (stderr.guru): rules for agents

Jordan Lowell's portfolio and brand site. Fully static Astro + Svelte site on Cloudflare Workers static assets. Hosting details: [docs/hosting.md](docs/hosting.md).

## Claude usage rules

- All building and fixing, including review and acceptance fixes, runs on Paseo's OpenCode provider (`opencode-go/kimi-k3`, or another Go model if it isn't available).
- Claude gives each PR exactly one review, on Sonnet. Use Opus only if Jordan asks.
- Batch acceptance fixes into one round per ticket.
- No Claude sessions overnight or while Jordan isn't around. Long or overnight work runs only on OpenCode.
- Compact or summarize context early. Don't carry a long session's whole history forward.
- Start a fresh session for each ticket or round, seeded with a short handoff (the ticket, relevant files, open issues).
- Keep CLAUDE.md short and current. Move long reference material into `docs/` and link to it.
- Ask for small, targeted edits and diffs, not full-file rewrites.
- Before big batches, check how much of Jordan's 5-hour Claude window is left. Stop cleanly with a handoff note instead of hitting the limit mid-task.
- Don't run Jordan's Claude subscription through Dirac's claude-code provider or any other third-party harness.
