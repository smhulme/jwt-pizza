# Curiosity Report: Self-Hosted vs. Freemium Cloud DevOps Tools (Grafana + Loki)

## 1. Topic & Why I Find It Interesting

Throughout CS 329, almost every DevOps tool we have used (AWS S3, GitHub Actions, GitHub Pages, and Grafana Cloud) uses a freemium pricing model. As a student, it is easy to take these free tiers for granted and wonder: _if companies give away 50 GB of log storage, 2,000 CI minutes, and free static hosting, how does this model actually end up making them more money? And from a DevOps perspective, when does it make sense to stay on a managed cloud tier vs. self-hosting the open-source software yourself?_

I wanted to pursue this "rabbit-hole" because though I am a Computer Science Major, I also am going for a Business minor. I like to understand the business reasons behind software decisions, and the freemium model for these major services is something that has interested me.

To look into this from a hands-on DevOps angle, I focused on logging and observability, specifically comparing Grafana Cloud's Free Tier against self-hosting Grafana + Loki in Docker, and hooking both up to my live `jwt-pizza` backend (`pizza.smhulme.click`). Instead of just reading pricing pages, I wanted to test the actual technical differences (ingestion latency, burst traffic, resource usage, auth/security setup, and live production log streaming) to see where the technical and financial break-even points really are.

---

## 2. Research Conducted

To understand how Loki works under the hood and how the costs of managed vs. self-hosted logging compare, I read through four main sources:

1. [Grafana Loki Architecture & Design Documentation](https://grafana.com/docs/loki/latest/get-started/architecture/): I looked into how Loki differs from traditional log engines. Instead of building a full-text index of every word in every log line, Loki only indexes metadata labels (like `component`, `level`, and `type`) and compresses the raw log chunks.
2. [Grafana Cloud Pricing & Free Tier Limits](https://grafana.com/pricing/): I checked the exact Free Tier limits (50 GB of logs/month, 14-day retention, and a hard cap that drops extra logs so free users never get a surprise bill) alongside the Pro Tier pricing (\$19/month base fee + ~\$0.05/GB processed + ~\$0.40/GB stored past 50 GB, with 30-day retention).
3. [AWS EC2](https://aws.amazon.com/ec2/pricing/on-demand/) & [EBS Pricing](https://aws.amazon.com/ebs/pricing/): I used these to estimate what it would actually cost to self-host Loki on AWS, using a `t3.small` Linux instance (\$0.0208/hr, or about \$15.18/month) plus EBS `gp3` storage (\$0.08/GB-month).
4. [Loki HTTP Push API & Multi-Tenancy](https://grafana.com/docs/loki/latest/reference/loki-http-api/): I verified that self-hosted Loki and Grafana Cloud use the exact same `/loki/api/v1/push` HTTP endpoint, which meant I could send logs to both without changing the payload format.

---

## 3. Current State of the Art

Modern cloud observability is usually broken into three parts: logs, metrics, and traces, with OpenTelemetry becoming the standard way to collect and send that data without getting locked into one vendor.

For log aggregation, most tools fall into one of two camps:

- **Full-text indexed stores (Elasticsearch / OpenSearch, Splunk, Datadog):** Great for searching arbitrary text across huge datasets, but they take a lot more RAM, CPU, and disk space because every token in every log line gets indexed.
- **Label-indexed, object-storage-backed stores (Grafana Loki):** Loki only indexes a small set of stream labels and stores compressed log chunks on disk or cheap object storage like S3. Because it needs way less hardware to run, it has become one of the most popular open-source logging backends.

On the business side, open-core freemium SaaS is everywhere in DevOps (Grafana Labs, GitHub, Cloudflare, MongoDB Atlas). Companies release the core software as open source and offer a generous free cloud tier. Developers pick it up fast on small projects, and once traffic, retention, compliance, or uptime requirements grow past the free tier, self-hosting starts to take real engineering time, so a steady percentage of free users end up converting into paying customers.

---

## 4. Experiments & Reproduction Path

I ran two hands-on experiments to compare the two setups:

1. **Controlled Ingestion & Query Benchmarks:** Pushing the same synthetic `jwt-pizza`-style JSON logs (`steady` and `burst` workloads) to both a local Docker Grafana + Loki stack and my Grafana Cloud Free Tier stack.
2. **Live Production Dual-Logging:** Temporarily exposing my local Loki container with a free Cloudflare Quick Tunnel (`cloudflared`) and editing `jwt-pizza-service/src/logger.js` so my live AWS ECS backend (`pizza.smhulme.click`) sent its production logs to both Grafana Cloud and my self-hosted Loki at the same time.

### Prerequisites

- Docker Desktop (with `docker compose`)
- Node.js 18+ (uses built-in `fetch`, zero npm dependencies)
- A Grafana Cloud Free Tier account (for the cloud comparison)

### Step-by-Step Reproduction Path

#### Step 1: Create the self-hosted Grafana + Loki configuration

Create a directory `loki-experiment/` with the following three files:

`grafana-datasources.yml` (auto-provisions Loki inside Grafana):

```yaml
apiVersion: 1

datasources:
  - name: Loki
    type: loki
    access: proxy
    url: http://loki:3100
    isDefault: true
    editable: true
```

`docker-compose.yml`:

```yaml
services:
  loki:
    image: grafana/loki:3.1.1
    ports:
      - "3100:3100"
    command: -config.file=/etc/loki/local-config.yaml
    volumes:
      - loki-data:/loki

  grafana:
    image: grafana/grafana:11.2.0
    ports:
      - "3000:3000"
    environment:
      - GF_AUTH_ANONYMOUS_ENABLED=true
      - GF_AUTH_ANONYMOUS_ORG_ROLE=Admin
    volumes:
      - ./grafana-datasources.yml:/etc/grafana/provisioning/datasources/datasources.yml:ro
    depends_on:
      - loki

volumes:
  loki-data:
```

`benchmark.js` (synthetic `jwt-pizza` log generator supporting `--target local|cloud` and `--mode steady|burst`, also saved in [loki-experiment/benchmark.js](loki-experiment/benchmark.js))

#### Step 2: Start the local stack and run the local benchmarks

```bash
cd loki-experiment
docker compose up -d

# Wait ~15 seconds for Loki ingester readiness
curl -s http://localhost:3100/ready

# Run steady (1,000 logs) and burst (5,000 logs) benchmarks
node benchmark.js --target local --mode steady
node benchmark.js --target local --mode burst

# Record container CPU and RAM usage
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}" \
  loki-experiment-loki-1 loki-experiment-grafana-1

# Test LogQL query execution time and compression stats
curl -s -G "http://localhost:3100/loki/api/v1/query" \
  --data-urlencode 'query=sum(count_over_time({app="jwt-pizza-benchmark"} | json | level="error" [15m]))' \
  -w "\nQuery time: %{time_total}s\n"
```

#### Step 3: Run the identical benchmarks against Grafana Cloud Free Tier

Export your Grafana Cloud Loki credentials (without committing them to git) and run the same script:

```bash
export LOKI_URL="https://logs-prod-XXX.grafana.net/loki/api/v1/push"
export LOKI_USER="YOUR_ACCOUNT_ID"
export LOKI_API_KEY="YOUR_API_KEY"

node benchmark.js --target cloud --mode steady
node benchmark.js --target cloud --mode burst
```

#### Step 4: Mirror live production logs from AWS ECS (`pizza.smhulme.click`)

1. Start a free Cloudflare Quick Tunnel on the Docker Compose network pointing to the local Loki container:
   ```bash
   docker run -d --name loki-tunnel --network loki-experiment_default \
     cloudflare/cloudflared:latest tunnel --no-autoupdate --url http://loki:3100
   docker logs loki-tunnel
   ```
2. Copy the generated `https://<random>.trycloudflare.com` URL and add a temporary dual-send `fetch` in `jwt-pizza-service/src/logger.js` alongside the existing Grafana Cloud `fetch`:
   ```js
   fetch("https://<random>.trycloudflare.com/loki/api/v1/push", {
     method: "post",
     body,
     headers: { "Content-Type": "application/json" },
   }).catch(() => {});
   ```
3. Push to `main` to deploy to AWS ECS via GitHub Actions, then query `{component="jwt-pizza-service"}` in both `http://localhost:3000/explore` and Grafana Cloud Explore.
4. Clean up after testing by reverting `logger.js` and stopping the tunnel (`docker rm -f loki-tunnel`) and containers (`docker compose down -v`).

---

### Experiment Results

#### 1. Ingestion Performance: Self-Hosted Loki vs. Grafana Cloud Free Tier

| Metric               | Self-Hosted Steady | Grafana Cloud Steady | Self-Hosted Burst |          Grafana Cloud Burst           |
| :------------------- | :----------------: | :------------------: | :---------------: | :------------------------------------: |
| Logs Sent            |  1,000 (50 × 20)   |   1,000 (50 × 20)    | 5,000 (50 × 100)  |            5,000 (50 × 100)            |
| Batches Succeeded    |      50 / 50       |       50 / 50        |      50 / 50      | 49 / 50 _(1 transient `fetch failed`)_ |
| HTTP 429 Rate Limits |         0          |          0           |         0         |                   0                    |
| Total Time           |       24.93s       |        69.33s        |       0.13s       |                 50.99s                 |
| Throughput           |   40.1 logs/sec    |    14.4 logs/sec     |  39,840 logs/sec  |             96.1 logs/sec              |
| Avg Batch Latency    |       8.1 ms       |       896.3 ms       |      2.5 ms       |               1,035.2 ms               |
| P95 Batch Latency    |      40.3 ms       |      2,014.8 ms      |      5.3 ms       |               1,700.1 ms               |

One important caveat: `benchmark.js` sends 50 batches one after another, so the big latency gap mostly comes from `localhost` vs. going over the public internet with HTTPS, TLS, token checks, and cloud replication, not raw Loki speed. In production, `jwt-pizza-service` fires off logs asynchronously without waiting on the response, so Grafana Cloud's ~1 second latency doesn't actually slow down user requests.

#### 2. Resource Footprint, Compression & Query Speed (Self-Hosted)

- Container Resource Usage (`docker stats`):
  - `loki-experiment-loki-1`: 0.58% CPU, 72.06 MiB RAM
  - `loki-experiment-grafana-1`: 0.08% CPU, 69.25 MiB RAM
  - Combined, the whole stack only used about 141.3 MiB of RAM, which easily fits on a small cloud VM.
- LogQL Query Speed & Compression: Running `sum(count_over_time({app="jwt-pizza-benchmark"} | json | level="error" [15m]))` scanned all 6,000 logs (975 KB) and matched 1,218 error lines in 17.5 ms of engine time (21.4 ms total HTTP time). Loki's ingester stats showed 687,078 bytes decompressed stored down to 53,598 bytes compressed—roughly a 12.8× compression ratio.

#### 3. Live Production Dual-Logging Comparison (`pizza.smhulme.click`)

After deploying the dual-send change (`version: 20261201.020331`) to AWS ECS, 227 live production log events (`193 info`, `27 warning`, `7 error`) showed up in both Grafana Cloud and my local Grafana at the same time, including normal `GET /` hits and even an automated bot scanning `/owa/auth/logon.aspx` (`404`).

Self-hosted local Grafana receiving live production logs from `pizza.smhulme.click`:

![Self-Hosted Local Grafana Live Logs](loki-experiment/local-grafana-live-logs.png)

Grafana Cloud receiving the same live production logs from `pizza.smhulme.click`:

![Grafana Cloud Live Logs](loki-experiment/cloud-grafana-live-logs.png)

Self-hosted local Grafana receiving all 6,000 synthetic benchmark logs (`steady` + `burst`):

![Self-Hosted Local Grafana Benchmark Logs](loki-experiment/local-grafana-benchmark.png)

Grafana Cloud receiving the 5,900 synthetic benchmark logs (`steady` + `burst`):

![Grafana Cloud Benchmark Logs](loki-experiment/grafana-cloud-benchmark.png)

#### 4. Cost & Freemium Break-Even Analysis

| Option                                   | Base Fee    | Log Storage / Ingestion         | Retention | Cost @ 50 GB/mo | Cost @ 100 GB/mo |              Cost @ 500 GB/mo               |
| :--------------------------------------- | :---------- | :------------------------------ | :-------- | :-------------: | :--------------: | :-----------------------------------------: |
| Grafana Cloud Free                       | \$0         | 50 GB/mo included (hard cap)    | 14 days   |       \$0       |     _Capped_     |                  _Capped_                   |
| Grafana Cloud Pro                        | \$19/mo     | 50 GB included, then ~\$0.45/GB | 30 days   |      \$19       |     ~\$41.50     |                  ~\$221.50                  |
| Self-Hosted (EC2 `t3.small` + EBS `gp3`) | ~\$15.18/mo | \$0.08/GB-mo (~10× compression) | Custom    |   ~\$16–\$17    |    ~\$17–\$18    | ~\$23–\$31 _(or ~\$35–\$45 on `t3.medium`)_ |

---

## 5. What I Learned

1. **Why the freemium model works so well:** Under 50 GB/month, Grafana Cloud Free is hard to beat as it costs \$0, takes almost no setup, and won't surprise you with overage charges. Even when I threw a 5,000-log burst at it, Grafana Cloud never once returned an HTTP `429` rate limit. Making it that easy to start gets teams comfortable building their dashboards, alerts, and LogQL queries in Grafana right away.
2. **Server cost break-even happens fast, but maintenance is the real catch:** Just looking at AWS pricing, self-hosting Loki on a `t3.small` looks cheaper than Grafana Cloud Pro almost right after passing 50 GB/month (around 55–60 GB/month), especially since Loki compressed the logs ~12.8× and only used ~141 MiB of RAM. Once I actually tried wiring up live production logs, though, I immediately ran into the extra work that comes with self-hosting:
   - **Networking & TLS:** My AWS service couldn't talk to my local Loki without me setting up a public HTTPS tunnel (or, in real production, managing an EC2 instance, a reverse proxy, and SSL certs).
   - **Security & permissions:** When I tried to query Grafana Cloud's `/query` endpoint with my push API key, it gave me a `401 Unauthorized` because Grafana Cloud separates `logs:write` and `logs:read` permissions by default. My self-hosted Loki had zero authentication out of the box, so making it safe for production would mean configuring auth proxies, token rotation, and firewall rules myself.
   - **Upkeep:** Running your own logging stack means you're on the hook for updates, disk-space alerts, retention cleanup, and keeping it online.
3. **Portability helps at scale, but convenience wins for smaller teams:** Because `jwt-pizza-service`'s `logger.js` worked with self-hosted Loki without changing the payload format at all, a company isn't trapped forever—if log volume grows into hundreds of gigabytes or terabytes a month, migrating to self-hosted makes real financial sense. For smaller teams, though, paying \$40–\$200/month to avoid spending developer hours maintaining a logging server is an easy trade-off, which is why the freemium model reliably turns free users into long-term paying customers.

While I am still a small developer working on class projects and experimenting only for the sake of understanding how things work, it makes sense to use the free version of many products that we use. Once I reach bigger companies at scale, it will begin to be a question of what is most secure and what is the cheapest for the company to increase profit. I have learned a lot from this report and I plan on diving further into similar topics as I continue my education.
