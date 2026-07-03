---
date: Jul 2, 2026
readTime: 10 min read
category: Open Source
title: Adding SO_REUSEPORT Multi-Worker Support to docker-pgbouncer
excerpt: "A ClickHouse post on scaling PgBouncer across CPU cores got me thinking, the most popular Docker image for PgBouncer doesn't do this at all. So I added it."
featured: true
---

A few days ago I came across [ClickHouse's post on how they scale PgBouncer](https://clickhouse.com/blog/pgbouncer-clickhouse-managed-postgres) in their managed Postgres offering. The core insight: PgBouncer is single-threaded, so they run a *fleet* of processes, one per core, all sharing port 5432 via Linux's `SO_REUSEPORT`. The kernel distributes incoming connections across them. On a 16-vCPU box they went from ~87k to ~336k transactions per second, and their single-process bottleneck disappeared.

My immediate reaction was: the most popular Docker image for running PgBouncer doesn't do any of this. [edoburu/docker-pgbouncer](https://github.com/edoburu/docker-pgbouncer) starts a single process and calls it a day. If you pull that image into a 4-core container, three of those cores are doing nothing useful for PgBouncer.

I wanted to see how hard it would be to add, what the actual numbers look like on a smaller scale, and whether the crossover point matched my intuition.

## How SO_REUSEPORT works here

`SO_REUSEPORT` has been in Linux since kernel 3.9. Normally only one process can bind a given `address:port`, but that constraint is lifted when every process opts in by setting the socket option before binding. The kernel then distributes connections across them using a hash of the client's IP and port. No userspace coordination, no shared memory.

PgBouncer added native support in v1.21. Setting `so_reuseport = 1` in the config is all it takes to make a single process participate. The other piece is the `[peers]` section: when a client sends a cancel request, the kernel may route it to a different process than the one holding the original backend connection. Peers let each worker forward the cancellation to the right sibling over a Unix socket.

## What I added to the Docker image

The image auto-generates `pgbouncer.ini` from environment variables and execs a single process. The change adds a `PGBOUNCER_WORKERS` variable. Set it to 4 and you get 4 workers. Leave it unset and the entrypoint reads the container's CPU quota from cgroups and sets it automatically:

```sh
_detect_cpus() {
  if [ -r /sys/fs/cgroup/cpu.max ]; then
    _quota=$(cut -d' ' -f1 /sys/fs/cgroup/cpu.max)
    _period=$(cut -d' ' -f2 /sys/fs/cgroup/cpu.max)
    if [ "${_quota}" != "max" ]; then
      echo $(( (_quota + _period - 1) / _period ))
      return
    fi
  fi
  echo 1
}
```

Using cgroups rather than `nproc` matters: `nproc` returns host CPUs and is useless inside a constrained container.

When `PGBOUNCER_WORKERS > 1`, the entrypoint:

1. Creates per-worker Unix socket directories at `/var/run/pgbouncer/<N>/`
2. Copies the base config to `/etc/pgbouncer/pgbouncer-<N>.ini`
3. Appends `so_reuseport = 1`, a unique `peer_id`, and a `[peers]` section pointing to every worker's socket
4. Launches all workers and runs a health loop; if any worker exits, all are stopped

Usage looks like this:

```sh
# Explicit worker count
docker run \
  -e DB_HOST=postgres \
  -e DB_USER=app \
  -e DB_PASSWORD=secret \
  -e PGBOUNCER_WORKERS=4 \
  -p 5432:5432 \
  edoburu/pgbouncer

# Auto-detect from container CPU quota
docker run --cpus=4 \
  -e DB_HOST=postgres \
  -e DB_USER=app \
  -e DB_PASSWORD=secret \
  -p 5432:5432 \
  edoburu/pgbouncer
```

Applications connect to port 5432 exactly as before. No client changes required.

## Benchmarking it

I set up three targets in Docker Compose and ran `pgbench` across client counts from 1 to 50:

- **postgres-direct:** baseline, no proxy
- **pgbouncer-single:** one worker, `POOL_MODE=transaction`, `DEFAULT_POOL_SIZE=20`
- **pgbouncer-multi:** four workers, identical config otherwise

Each run: 15 seconds, 4 parallel pgbench jobs, scale factor 10 (~150MB). This is a laptop, not AWS. ClickHouse's numbers are much larger, but the *shape* of the results should hold.

<svg viewBox="0 0 700 315" xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:700px;font-family:system-ui,sans-serif;overflow:visible;margin:1.5rem 0">
  <text x="65" y="14" font-size="12" font-weight="600" fill="#374151">Throughput (TPS) — higher is better</text>
  <line x1="65" y1="180" x2="680" y2="180" stroke="#E5E7EB" stroke-width="1"/>
  <line x1="65" y1="100" x2="680" y2="100" stroke="#E5E7EB" stroke-width="1"/>
  <line x1="65" y1="20" x2="680" y2="20" stroke="#E5E7EB" stroke-width="1"/>
  <line x1="65" y1="260" x2="680" y2="260" stroke="#9CA3AF" stroke-width="1"/>
  <line x1="65" y1="260" x2="65" y2="20" stroke="#9CA3AF" stroke-width="1"/>
  <text x="60" y="263" font-size="11" fill="#6B7280" text-anchor="end">0</text>
  <text x="60" y="183" font-size="11" fill="#6B7280" text-anchor="end">5k</text>
  <text x="60" y="103" font-size="11" fill="#6B7280" text-anchor="end">10k</text>
  <text x="60" y="23" font-size="11" fill="#6B7280" text-anchor="end">15k</text>
  <text x="65" y="275" font-size="11" fill="#6B7280" text-anchor="middle">1</text>
  <text x="219" y="275" font-size="11" fill="#6B7280" text-anchor="middle">5</text>
  <text x="373" y="275" font-size="11" fill="#6B7280" text-anchor="middle">10</text>
  <text x="526" y="275" font-size="11" fill="#6B7280" text-anchor="middle">25</text>
  <text x="680" y="275" font-size="11" fill="#6B7280" text-anchor="middle">50</text>
  <text x="372" y="290" font-size="11" fill="#6B7280" text-anchor="middle">concurrent clients</text>
  <polyline points="65,212 219,131 373,94 526,65 680,38" fill="none" stroke="#9CA3AF" stroke-width="2" stroke-dasharray="5,3"/>
  <polyline points="65,232 219,157 373,131 526,134 680,133" fill="none" stroke="#3B82F6" stroke-width="2"/>
  <polyline points="65,231 219,166 373,182 526,92 680,87" fill="none" stroke="#7C3AED" stroke-width="2.5"/>
  <circle cx="65" cy="212" r="3" fill="#9CA3AF"/><circle cx="219" cy="131" r="3" fill="#9CA3AF"/><circle cx="373" cy="94" r="3" fill="#9CA3AF"/><circle cx="526" cy="65" r="3" fill="#9CA3AF"/><circle cx="680" cy="38" r="3" fill="#9CA3AF"/>
  <circle cx="65" cy="232" r="3" fill="#3B82F6"/><circle cx="219" cy="157" r="3" fill="#3B82F6"/><circle cx="373" cy="131" r="3" fill="#3B82F6"/><circle cx="526" cy="134" r="3" fill="#3B82F6"/><circle cx="680" cy="133" r="3" fill="#3B82F6"/>
  <circle cx="65" cy="231" r="4" fill="#7C3AED"/><circle cx="219" cy="166" r="4" fill="#7C3AED"/><circle cx="373" cy="182" r="4" fill="#7C3AED"/><circle cx="526" cy="92" r="4" fill="#7C3AED"/><circle cx="680" cy="87" r="4" fill="#7C3AED"/>
  <line x1="65" y1="305" x2="85" y2="305" stroke="#9CA3AF" stroke-width="2" stroke-dasharray="5,3"/>
  <text x="90" y="309" font-size="11" fill="#6B7280">postgres direct</text>
  <line x1="220" y1="305" x2="240" y2="305" stroke="#3B82F6" stroke-width="2"/>
  <text x="245" y="309" font-size="11" fill="#6B7280">pgbouncer single</text>
  <line x1="385" y1="305" x2="405" y2="305" stroke="#7C3AED" stroke-width="2.5"/>
  <text x="410" y="309" font-size="11" fill="#6B7280">pgbouncer multi (4 workers)</text>
</svg>

<svg viewBox="0 0 700 315" xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:700px;font-family:system-ui,sans-serif;overflow:visible;margin:1.5rem 0 2.5rem">
  <text x="65" y="14" font-size="12" font-weight="600" fill="#374151">Avg Latency (ms) — lower is better</text>
  <line x1="65" y1="191" x2="680" y2="191" stroke="#E5E7EB" stroke-width="1"/>
  <line x1="65" y1="123" x2="680" y2="123" stroke="#E5E7EB" stroke-width="1"/>
  <line x1="65" y1="54" x2="680" y2="54" stroke="#E5E7EB" stroke-width="1"/>
  <line x1="65" y1="260" x2="680" y2="260" stroke="#9CA3AF" stroke-width="1"/>
  <line x1="65" y1="260" x2="65" y2="20" stroke="#9CA3AF" stroke-width="1"/>
  <text x="60" y="263" font-size="11" fill="#6B7280" text-anchor="end">0ms</text>
  <text x="60" y="194" font-size="11" fill="#6B7280" text-anchor="end">2ms</text>
  <text x="60" y="126" font-size="11" fill="#6B7280" text-anchor="end">4ms</text>
  <text x="60" y="57" font-size="11" fill="#6B7280" text-anchor="end">6ms</text>
  <text x="65" y="275" font-size="11" fill="#6B7280" text-anchor="middle">1</text>
  <text x="219" y="275" font-size="11" fill="#6B7280" text-anchor="middle">5</text>
  <text x="373" y="275" font-size="11" fill="#6B7280" text-anchor="middle">10</text>
  <text x="526" y="275" font-size="11" fill="#6B7280" text-anchor="middle">25</text>
  <text x="680" y="275" font-size="11" fill="#6B7280" text-anchor="middle">50</text>
  <text x="372" y="290" font-size="11" fill="#6B7280" text-anchor="middle">concurrent clients</text>
  <polyline points="65,249 219,239 373,227 526,190 680,137" fill="none" stroke="#9CA3AF" stroke-width="2" stroke-dasharray="5,3"/>
  <polyline points="65,240 219,234 373,217 526,151 680,45" fill="none" stroke="#3B82F6" stroke-width="2"/>
  <polyline points="65,241 219,231 373,190 526,178 680,101" fill="none" stroke="#7C3AED" stroke-width="2.5"/>
  <circle cx="65" cy="249" r="3" fill="#9CA3AF"/><circle cx="219" cy="239" r="3" fill="#9CA3AF"/><circle cx="373" cy="227" r="3" fill="#9CA3AF"/><circle cx="526" cy="190" r="3" fill="#9CA3AF"/><circle cx="680" cy="137" r="3" fill="#9CA3AF"/>
  <circle cx="65" cy="240" r="3" fill="#3B82F6"/><circle cx="219" cy="234" r="3" fill="#3B82F6"/><circle cx="373" cy="217" r="3" fill="#3B82F6"/><circle cx="526" cy="151" r="3" fill="#3B82F6"/><circle cx="680" cy="45" r="3" fill="#3B82F6"/>
  <circle cx="65" cy="241" r="4" fill="#7C3AED"/><circle cx="219" cy="231" r="4" fill="#7C3AED"/><circle cx="373" cy="190" r="4" fill="#7C3AED"/><circle cx="526" cy="178" r="4" fill="#7C3AED"/><circle cx="680" cy="101" r="4" fill="#7C3AED"/>
  <line x1="65" y1="305" x2="85" y2="305" stroke="#9CA3AF" stroke-width="2" stroke-dasharray="5,3"/>
  <text x="90" y="309" font-size="11" fill="#6B7280">postgres direct</text>
  <line x1="220" y1="305" x2="240" y2="305" stroke="#3B82F6" stroke-width="2"/>
  <text x="245" y="309" font-size="11" fill="#6B7280">pgbouncer single</text>
  <line x1="385" y1="305" x2="405" y2="305" stroke="#7C3AED" stroke-width="2.5"/>
  <text x="410" y="309" font-size="11" fill="#6B7280">pgbouncer multi (4 workers)</text>
</svg>

**Throughput (TPS, excluding connection time) — higher is better**

| Clients | postgres direct | pgbouncer single | pgbouncer multi | vs single |
|---------|----------------:|-----------------:|----------------:|----------:|
| 1 | 3,024 | 1,732 | 1,813 | +5% |
| 5 | 8,045 | 6,462 | 5,888 | −9% |
| 10 | 10,378 | 8,041 | 4,864 | **−40%** |
| 25 | 12,188 | 7,887 | 10,492 | **+33%** |
| 50 | 13,897 | 7,963 | 10,793 | **+36%** |

**Average latency (ms) — lower is better**

| Clients | postgres direct | pgbouncer single | pgbouncer multi |
|---------|----------------:|-----------------:|----------------:|
| 1 | 0.33 | 0.58 | 0.55 |
| 5 | 0.62 | 0.77 | 0.85 |
| 10 | 0.96 | 1.24 | **2.06** |
| 25 | 2.05 | 3.17 | **2.38** |
| 50 | 3.60 | 6.28 | **4.63** |

## The number that surprised me

Multi is 40% *slower* at 10 clients. I didn't expect that going in.

Here's why it happens: with `DEFAULT_POOL_SIZE=20` and 4 workers, each worker maintains its own pool. Ten clients get hashed across 4 workers (maybe 3 land on worker 1, 2 on worker 2, etc.), but each worker still opens up to 20 server connections to Postgres. You've fragmented a shared resource across 4 processes, and the overhead shows.

The crossover is right at `DEFAULT_POOL_SIZE`. A single PgBouncer with a pool of 20 handles 20 concurrent server connections before queuing starts. Once client concurrency exceeds that, the single worker is queuing and the 4-worker setup wins, because it effectively has 4×20=80 server connections available before queuing begins. Look at single's TPS from 10 to 50 clients: 8,041 to 7,963. Dead flat. One thread, saturated. Multi goes from 4,864 to 10,793 over the same range.

This matches the pattern ClickHouse described, just at a different scale. Their single process peaked around 87k TPS on 16 vCPUs; the fleet hit 336k. The ceiling exists at any scale, and `SO_REUSEPORT` lifts it.

## One thing to know about the admin console

With `SO_REUSEPORT` active, the kernel picks which worker handles each TCP connection. Connect to `localhost:5432/pgbouncer` and you'll land on a random worker. If you need `SHOW STATS` or `SHOW POOLS` from a specific one, use its Unix socket:

```sh
psql "host=/var/run/pgbouncer/1 dbname=pgbouncer"
psql "host=/var/run/pgbouncer/2 dbname=pgbouncer"
```

## Worth it?

If your workload stays comfortably under `DEFAULT_POOL_SIZE` concurrent connections, probably not; you'll actually regress slightly. But if you're seeing PgBouncer's event loop saturate, or your containers have multiple CPUs doing nothing useful for the proxy, setting `PGBOUNCER_WORKERS` to match your CPU allocation is a low-effort change with real headroom.

ClickHouse's post covers the production framing in much more depth and is worth reading alongside this. This was mostly me wanting to know whether the same technique translated to the Docker image most people actually use.

---

*References: [ClickHouse — Scaling PgBouncer in Managed Postgres](https://clickhouse.com/blog/pgbouncer-clickhouse-managed-postgres) · [edoburu/docker-pgbouncer](https://github.com/edoburu/docker-pgbouncer)*
