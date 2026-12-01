// CellGuard API Gateway 진입점
//
// 순서: HTTP 서버 기동 → 스키마 마이그레이션(DB 가 늦게 뜨면 재시도) → MQTT 수신·Influx 재동기화 시작.
// 마이그레이션이 끝나기 전에 MQTT 메시지를 저장하면 새 테이블(ai_predictions 등)이 없어 실패하므로 기다린다.
const http = require('http');

const { createApp, warnAuthConfig } = require('./src/app');
const db = require('./src/db/postgres');
const { runMigrationsWithRetry } = require('./src/db/migrations');
const { startMqtt } = require('./src/mqtt/mqttClient');
const { retryUnsyncedTelemetry } = require('./src/db/influxTelemetryRepository');
const { initWebSocket } = require('./src/websocket/wsServer');
const { startDeviceStatusMonitor, stopDeviceStatusMonitor } = require('./src/websocket/deviceStatusMonitor');

const PORT = Number(process.env.PORT) || 3000;
const RESYNC_INTERVAL_MS = 30000;

warnAuthConfig();

const app = createApp();

// InfluxDB 미동기화 데이터 재시도
let retryRunning = false;

async function runRetry() {
  if (retryRunning) return;

  retryRunning = true;

  try {
    await retryUnsyncedTelemetry();
  } catch (error) {
    console.error('[InfluxDB] 재동기화 오류:', error.message);
  } finally {
    retryRunning = false;
  }
}

async function startBackground() {
  const migrated = await runMigrationsWithRetry(db);
  if (!migrated) {
    // 스키마가 맞지 않으면 저장이 계속 실패하므로, 컨테이너가 재시작되게 종료한다
    console.error('[Migration] 스키마 마이그레이션에 실패해 종료합니다.');
    process.exit(1);
  }

  // MQTT 연결 시작
  startMqtt();

  // 30초마다 자동으로 미동기화 데이터 재동기화
  setInterval(runRetry, RESYNC_INTERVAL_MS);
}

const server = http.createServer(app);

// WebSocket 서버 초기화
const wss = initWebSocket(server);

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`WebSocket running at ws://localhost:${PORT}/api/v1/ws`);

  startDeviceStatusMonitor();
  startBackground();
});

server.on('close', () => {
  stopDeviceStatusMonitor();
  wss.close();
});
