#!/usr/bin/env node

/**
 * Loki Ingestion Benchmark Script (Zero external dependencies, Node 18+)
 *
 * Usage:
 *   # Steady test against local self-hosted Loki
 *   node benchmark.js --target local --mode steady
 *
 *   # Burst test against local self-hosted Loki
 *   node benchmark.js --target local --mode burst
 *
 *   # Against Grafana Cloud (set env vars first)
 *   LOKI_URL="https://logs-prod-xxx.grafana.net/loki/api/v1/push" \
 *   LOKI_USER="123456" \
 *   LOKI_API_KEY="glc_..." \
 *   node benchmark.js --target cloud --mode steady
 */

const args = process.argv.slice(2);
function getArg(name, defaultVal) {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : defaultVal;
}

const target = getArg('target', 'local'); // 'local' | 'cloud'
const mode = getArg('mode', 'steady');    // 'steady' | 'burst'

const config = {
  steady: { totalLogs: 1000, batchSize: 20, delayMs: 500 },
  burst: { totalLogs: 5000, batchSize: 100, delayMs: 0 },
}[mode];

if (!config) {
  console.error(`Unknown mode "${mode}". Use --mode steady or --mode burst.`);
  process.exit(1);
}

const url =
  target === 'cloud'
    ? process.env.LOKI_URL
    : 'http://localhost:3100/loki/api/v1/push';

if (target === 'cloud' && (!url || !process.env.LOKI_USER || !process.env.LOKI_API_KEY)) {
  console.error('For --target cloud, set LOKI_URL, LOKI_USER, and LOKI_API_KEY.');
  process.exit(1);
}

const headers = { 'Content-Type': 'application/json' };
if (target === 'cloud') {
  const auth = Buffer.from(`${process.env.LOKI_USER}:${process.env.LOKI_API_KEY}`).toString('base64');
  headers.Authorization = `Basic ${auth}`;
}

const endpoints = ['/api/order', '/api/auth', '/api/menu', '/api/franchise'];
const levels = ['info', 'info', 'info', 'warn', 'error'];

function buildBatch(batchSize, startIndex) {
  const baseNs = BigInt(Date.now()) * 1_000_000n;
  const values = [];

  for (let i = 0; i < batchSize; i++) {
    const level = levels[Math.floor(Math.random() * levels.length)];
    const endpoint = endpoints[Math.floor(Math.random() * endpoints.length)];
    const status = level === 'error' ? 500 : level === 'warn' ? 429 : 200;
    const logLine = JSON.stringify({
      id: startIndex + i,
      level,
      endpoint,
      status,
      durationMs: Math.floor(Math.random() * 250) + 5,
      message: `Handled ${endpoint} with status ${status}`,
    });
    // Ensure strictly increasing nanosecond timestamps within a stream
    values.push([(baseNs + BigInt(i)).toString(), logLine]);
  }

  return {
    streams: [
      {
        stream: {
          app: 'jwt-pizza-benchmark',
          target,
          mode,
        },
        values,
      },
    ],
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run() {
  const totalBatches = Math.ceil(config.totalLogs / config.batchSize);
  const latencies = [];
  let succeeded = 0;
  let failed = 0;
  let rateLimited = 0;

  console.log(`Starting ${mode} benchmark -> ${target} (${url})`);
  console.log(`Sending ${config.totalLogs} logs in ${totalBatches} batches of ${config.batchSize}...\n`);

  const startTime = performance.now();

  for (let b = 0; b < totalBatches; b++) {
    const payload = buildBatch(config.batchSize, b * config.batchSize);
    const t0 = performance.now();

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const elapsed = performance.now() - t0;
      latencies.push(elapsed);

      if (res.ok) {
        succeeded++;
      } else {
        failed++;
        if (res.status === 429) rateLimited++;
        const text = await res.text();
        console.warn(`Batch ${b + 1}/${totalBatches} failed: HTTP ${res.status} - ${text.slice(0, 120)}`);
      }
    } catch (err) {
      failed++;
      console.error(`Batch ${b + 1}/${totalBatches} error:`, err.message);
    }

    if (config.delayMs > 0 && b < totalBatches - 1) {
      await sleep(config.delayMs);
    }
  }

  const totalSec = (performance.now() - startTime) / 1000;
  latencies.sort((a, b) => a - b);
  const avgLatency = latencies.length
    ? latencies.reduce((a, b) => a + b, 0) / latencies.length
    : 0;
  const p95Latency = latencies.length
    ? latencies[Math.floor(latencies.length * 0.95)]
    : 0;

  console.log('\n--- Benchmark Summary ---');
  console.log(`Target:          ${target}`);
  console.log(`Mode:            ${mode}`);
  console.log(`Total logs:      ${config.totalLogs}`);
  console.log(`Batches OK:      ${succeeded}/${totalBatches}`);
  console.log(`Batches Failed:  ${failed} (HTTP 429 rate-limited: ${rateLimited})`);
  console.log(`Total time:      ${totalSec.toFixed(2)}s`);
  console.log(`Throughput:      ${((succeeded * config.batchSize) / totalSec).toFixed(1)} logs/sec`);
  console.log(`Avg latency:     ${avgLatency.toFixed(1)} ms`);
  console.log(`P95 latency:     ${p95Latency.toFixed(1)} ms`);
}

run();
