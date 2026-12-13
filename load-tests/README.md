# Load tests

k6 scripts used to measure the API, find the bottleneck and check each fix.
All numbers below come from a laptop running the app, MySQL and Redis in Docker (4 CPUs),
so they show trends, not production capacity.

## Scripts

| Script        | What it does                                                                 |
|---------------|------------------------------------------------------------------------------|
| `hello.js`    | 10 users on `/actuator/health`, a smoke test for k6 itself                   |
| `seed.js`     | Creates 10 categories, 5 locations and 2,000 products with stock (run once)  |
| `products.js` | 10 users on the products list for 20s                                        |
| `baseline.js` | The main test: ramps up to 50 users for 3m30s over four endpoints            |

`baseline.js` calls the products list (random page 0 to 49), product search, the stock-levels list
and the low-stock report. The target is p95 under 500ms per endpoint and under 1% errors.

## Running

```powershell
docker compose up -d --build
$env:ADMIN_PASSWORD = Read-Host "Admin password"   # set it in the same terminal as k6
k6 run load-tests/seed.js                           # once, on an empty database
k6 run load-tests/baseline.js
```

Run `baseline.js` twice and keep the second result: the first run warms up the JVM and the MySQL buffer pool.

## Results

| Change                                   | req/s    | low-stock avg / p95 | DB statements per request |
|------------------------------------------|----------|---------------------|---------------------------|
| Baseline                                 | 64       |                     | 8                         |
| Hikari `auto-commit=false`               |          |                     | 5                         |
| Redis cache for the low-stock report     | 81       | 275ms / 701ms       | 5                         |
| Roles read from the JWT, no user lookup  | 89 to 95 | 24ms / 60ms         | 3                         |

The list endpoints still miss the target: 450 to 650ms on average, p95 above 1s.

## Findings

### MySQL is the bottleneck
`docker stats` during the test: **MySQL 332% CPU** (out of 400%), the app 73%, Redis 3%.
More app instances would not help, because they would all wait for the same MySQL.

### Where the database time goes
From `performance_schema.events_statements_summary_by_digest` after one run:

| Query                              | Calls  | Avg     | Total  |
|------------------------------------|--------|---------|--------|
| Stock-levels list                  | 4,894  | 123ms   | 600s   |
| Products list (random page)        | 4,894  | 116ms   | 569s   |
| Stock-levels COUNT                 | 4,998  | 58ms    | 292s   |
| Products list (page 0) and search  | 5,102  | 33ms    | 167s   |
| Products COUNT                     | 9,996  | 8ms     | 83s    |
| Low-stock report                   | **1**  |         |        |

- The low-stock query ran once in the whole test: every other request was served by Redis.
- The COUNTs that `Page` needs are about 21% of the database time. Switching to `Slice` would drop them
  but remove the totals from the API, so the endpoints keep `Page`.
- Alone, these queries take 6 to 37ms (EXPLAIN ANALYZE). Under load they average over 100ms because
  they wait for CPU.

### Indexes
- **Products** `(is_active, name)`: a forced plan reads 420 rows and skips the sort (2.4ms against 5.9ms).
  The optimizer still prefers the full scan on 2,000 rows. The index is added anyway (Flyway V2), so the
  sort stays cheap as the table grows.
- **Stock levels**: walking the `(product_id, location_id)` unique index with `STRAIGHT_JOIN` and
  `FORCE INDEX` takes 6.6ms against 17 to 37ms. Not applied: it needs a native query (no `@EntityGraph`,
  hand-written count and mapping), a hard-coded index name, and changes the default sort from SKU to ID.

### Why only the low-stock report is cached
The lists (stock levels, products) are not cached in Redis:
- **Many keys:** every page, size, sort and filter is a separate cache entry, and most are rarely
  requested twice, so the cache would mostly miss.
- **Frequent writes:** every stock movement changes quantities. `@CacheEvict(allEntries = true)` would empty
  the cache on each movement, so in real use it would rarely be filled.
- **Freshness matters:** people decide from stock quantities, and stale numbers can cause wrong shipments.

Caching them would make `baseline.js` look much better (it only reads, over 50 pages), but that would be
tuning for the test, not for real use.

### Connection pool
| Pool size | req/s | Avg   | Waiting for a connection |
|-----------|-------|-------|--------------------------|
| 10        | 88.7  | 436ms | ~38 requests, ~384ms each |
| 30        | 84.3  | 457ms | ~17 requests             |

With 10 connections the pool was always full, and most of each request was spent waiting for one.
With 30, the wait moved into MySQL: fewer requests queued, but each query got slower (stock-levels from
635ms to 792ms) and throughput did not improve. The pool stays at the default of 10,
close to HikariCP's guideline of cores × 2 + 1 = 9.

### Virtual threads (not measured)
Not enabled. With 50 users, Tomcat's 200 threads were never the limit; MySQL's CPU is.
They make waiting cheaper, not queries faster, so they become useful with thousands of concurrent
requests that wait on slow calls (for example a payment provider).

## Several instances behind nginx

Compose runs two app containers (`deploy.replicas: 2`) behind nginx (`nginx/nginx.conf`).
nginx is the only service published on port 8081; the apps are reachable only inside the Docker network.
Docker's DNS resolves `app` to every container, and nginx sends requests to them in turn (round robin).

This works because no instance keeps state of its own: JWTs are checked by signature,
refresh tokens are in MySQL and the cache is in Redis, all shared.

### Throughput
Runs alternated so that a slower or faster laptop affects every setup the same way:

| Run | Setup           | req/s |
|-----|-----------------|-------|
| 1   | nginx, 1 app    | 61.5  |
| 2   | direct, 1 app   | 70.5  |
| 3   | nginx, 1 app    | 64.1  |
| 4   | direct, 1 app   | 63.8  |
| 5   | nginx, 2 apps   | 54.4  |
| 6   | nginx, 2 apps   | 51.7  |
| 7   | nginx, 1 app    | 45.8  |

- **nginx costs little:** about 63 req/s through it against about 67 direct, within the noise.
- **A second instance adds nothing:** runs 5 and 6 match run 7 next to them (the laptop had slowed down,
  which is why run 7 is lower than runs 1 and 3). MySQL stayed at 250 to 370% CPU, and all containers
  share the same 4 CPUs, so the second JVM only takes CPU from the database.
- Scaling out pays off when the app is the bottleneck and each instance has its own machine.

### Failover
With one instance stopped (`docker stop`), every request still returned 200. nginx retried the request on
the other instance (the `X-Upstream` response header showed both addresses for that request), then skipped
the stopped one for 10 seconds. GET requests are retried; POST requests are not, since a retry could record
a stock movement twice.

### Keep-alive
Without `keepalive` in the upstream (plus `proxy_http_version 1.1` and an empty `Connection` header),
nginx opens and closes a new connection to the app for every request.

A lesson from measuring it: early runs through nginx gave 23 to 29 req/s, which looked like keep-alive was
missing. In fact nginx had never reloaded its config (it reads it only at startup), and the same config
later gave 77 req/s. The slow runs were the laptop. Check that a change is live before measuring it, and
alternate the setups instead of comparing runs from different times.

### The client's IP
nginx sets `X-Forwarded-For`, and `server.forward-headers-strategy=native` makes Tomcat use it as the
client address. Per-IP rate limiting depends on it. Tested by logging the address the app sees
(Tomcat access log) for a normal request and for one that sends `X-Forwarded-For: 1.2.3.4` itself:

| nginx setting                           | Normal request | Fake header       |
|-----------------------------------------|----------------|-------------------|
| no `X-Forwarded-For`                    | nginx's IP     | 1.2.3.4 (spoofed) |
| `$proxy_add_x_forwarded_for` (append)   | client IP      | 1.2.3.4 (spoofed) |
| `$remote_addr` (overwrite, used)        | client IP      | client IP         |

- Without the header every user looks like nginx, and a client's own header reaches the app unchanged.
- Append keeps the client's value and adds the real address after it. Tomcat reads the list from the right
  and skips trusted (private) addresses; locally the real address is Docker's private gateway, so the fake
  one won. On a public server the real address would stop it, but that depends on the app's settings.
- Overwrite sends only the address of the connection, which a client can't fake. Append is for when
  another proxy (a cloud load balancer) sits in front of nginx.
- Locally the client IP is Docker's gateway (172.19.0.1), not the laptop's, because Docker Desktop forwards
  the traffic into its network.

### Starting on an empty database
Both instances start together, so `AdminSeeder` can race: both find no admin and both insert one.
The unique email lets only one insert succeed. The other catches `DataIntegrityViolationException` and
carries on instead of failing at startup. Tested with a separate Compose project on an empty database:
one instance logged "Seeded initial admin account", the other "already created by another instance",
and both became healthy. Flyway needs no such handling: it takes a database lock, and the two instances
applied V1 and V2 one after the other.

## Diagnostic queries

Reset the statement statistics before a run, then read them after it:
```sql
TRUNCATE performance_schema.events_statements_summary_by_digest;

SELECT LEFT(DIGEST_TEXT, 70) AS statement, COUNT_STAR AS calls,
       ROUND(AVG_TIMER_WAIT / 1e9, 2) AS avg_ms, ROUND(SUM_TIMER_WAIT / 1e12, 1) AS total_s
FROM performance_schema.events_statements_summary_by_digest
ORDER BY SUM_TIMER_WAIT DESC LIMIT 8;
```

Plan and real timings of a single query (read the output bottom-up):
```sql
EXPLAIN ANALYZE SELECT ...;
```

CPU per container during a run:
```powershell
docker stats --no-stream
```

Connection pool during a run (needs an admin token): `/actuator/metrics/hikaricp.connections.active`,
`hikaricp.connections.pending` and, afterwards, `hikaricp.connections.acquire`.
