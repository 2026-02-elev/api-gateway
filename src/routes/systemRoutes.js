// 운영 모니터링 (계약 G, 명세 8장)
//
//   GET /api/v1/system/metrics   관리자 JWT
//
// 호스트 CPU 부하·메모리·디스크, 게이트웨이 프로세스, 의존 서비스(postgres/influx/mqtt/mlops) 상태.
// 1GB 서버에서 가볍게: 결과를 5초 캐시하고, 의존 서비스 확인은 각각 2초 안에 끝낸다.
const fs = require('node:fs');
const os = require('node:os');
const express = require('express');

const db = require('../db/postgres');
const influx = require('../db/influx');
const { isConnected: mqttConnected } = require('../mqtt/mqttClient');
const { memoAsync } = require('../utils/memoAsync');

const router = express.Router();

const CHECK_TIMEOUT_MS = 2000;

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function check(name, fn) {
  const started = Date.now();
  try {
    const ok = await withTimeout(Promise.resolve().then(fn), CHECK_TIMEOUT_MS);
    return { status: ok === false ? 'down' : 'up', latency_ms: Date.now() - started };
  } catch (error) {
    return { status: 'down', latency_ms: Date.now() - started, error: error.message.slice(0, 200) };
  }
}

// /proc/meminfo 의 MemAvailable (리눅스). 없으면 os.freemem()
async function availableMemoryBytes() {
  try {
    const text = await fs.promises.readFile('/proc/meminfo', 'utf8');
    const match = /^MemAvailable:\s+(\d+)\s+kB/m.exec(text);
    if (match) return Number(match[1]) * 1024;
  } catch {
    // 리눅스가 아니면 아래로
  }
  return os.freemem();
}

async function diskUsage(path) {
  try {
    const stat = await fs.promises.statfs(path);
    const total = stat.blocks * stat.bsize;
    const available = stat.bavail * stat.bsize;
    const used = total - stat.bfree * stat.bsize;
    return {
      path,
      total_bytes: total,
      used_bytes: used,
      available_bytes: available,
      used_ratio: total > 0 ? Number((used / total).toFixed(4)) : null,
    };
  } catch (error) {
    return { path, error: error.message };
  }
}

async function collectMetrics() {
  const mlopsUrl = process.env.MLOPS_URL;
  const [memAvailable, disk, postgres, influxdb, mlops] = await Promise.all([
    availableMemoryBytes(),
    diskUsage(process.env.DISK_PATH || '/'),
    check('postgres', () => db.query('SELECT 1')),
    check('influxdb', () => influx.checkHealth(CHECK_TIMEOUT_MS)),
    mlopsUrl
      ? check('mlops', async () => {
        const response = await fetch(new URL('health', mlopsUrl.endsWith('/') ? mlopsUrl : `${mlopsUrl}/`), {
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        });
        return response.ok;
      })
      : Promise.resolve({ status: 'unconfigured' }),
  ]);

  const memory = process.memoryUsage();
  const totalMem = os.totalmem();

  return {
    collected_at: new Date().toISOString(),
    host: {
      hostname: os.hostname(),
      uptime_s: Math.round(os.uptime()),
      cpu: {
        cores: os.cpus().length,
        loadavg: os.loadavg().map((v) => Number(v.toFixed(2))),
      },
      memory: {
        total_bytes: totalMem,
        available_bytes: memAvailable,
        used_ratio: Number(((totalMem - memAvailable) / totalMem).toFixed(4)),
      },
      disk,
    },
    gateway: {
      pid: process.pid,
      node_version: process.version,
      uptime_s: Math.round(process.uptime()),
      memory: {
        rss_bytes: memory.rss,
        heap_used_bytes: memory.heapUsed,
        heap_total_bytes: memory.heapTotal,
      },
    },
    dependencies: {
      postgres,
      influxdb,
      mqtt: { status: mqttConnected() ? 'up' : 'down' },
      mlops,
    },
  };
}

const cachedMetrics = memoAsync(collectMetrics, { ttlMs: 5000, maxEntries: 1 });

router.get('/system/metrics', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await cachedMetrics());
  } catch (error) {
    console.error('[System metrics 실패]', error.message);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: '시스템 상태를 읽지 못했습니다.', detail: {} },
    });
  }
});

module.exports = router;
