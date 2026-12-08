# Portfolio (stderr.guru): rules for agents

Jordan Lowell's portfolio and brand site. Fully static Astro + Svelte site on Cloudflare Workers static assets. Hosting details: [docs/hosting.md](docs/hosting.md).

## Claude usage rules

- All building and fixing, including review and acceptance fixes, runs on Paseo's OpenCode provider (`opencode-go/kimi-k3`, or another Go model if it isn't available).
- Claude gives each PR exactly one review, on Sonnet. Use Opus only if Jordan asks.
- Batch acceptance fixes into one round per ticket.
- No Claude sessions overnight or while Jordan isn't around. Long or overnight work runs only on OpenCode.
- Each ticket gets one short Claude planning session. It writes the ticket's handoff file (spec, files to touch, acceptance checks), launches the OpenCode builder through the Paseo skills or the `paseo` CLI, and exits. It never stays open to watch.
- Long-running manager roles (overnight runs, retry loops, coordinating several builders) go to an OpenCode agent in Plan mode on a strong Go model such as `opencode-go/kimi-k3.1-pro`, never to Claude.
- Claude comes back only for the single review, in a fresh Sonnet session.
- The orchestrating bot kicks off work, checks status, keeps Linear up to date and reports. Planning, debugging and review reasoning belong to the Paseo agents.
- Compact or summarize context early. Don't carry a long session's whole history forward.
- Start a fresh session for each ticket or round, seeded with a short handoff (the ticket, relevant files, open issues).
- Keep CLAUDE.md short and current. Move long reference material into `docs/` and link to it.
- Ask for small, targeted edits and diffs, not full-file rewrites.
- Before big batches, check how much of Jordan's 5-hour Claude window is left. Stop cleanly with a handoff note instead of hitting the limit mid-task.
- Don't run Jordan's Claude subscription through Dirac's claude-code provider or any other third-party harness.
