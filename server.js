const express = require('express');
const { startMqtt } = require('./src/mqtt/mqttClient');
const db = require('./src/db/postgres');
const { retryUnsyncedTelemetry } = require('./src/db/influxTelemetryRepository');
const aiDataRoutes = require('./src/routes/aiDataRoutes');
const aiResultRoutes = require('./src/routes/aiResultRoutes');
const modelRoutes = require('./src/routes/modelRoutes');
const otaRoutes = require('./src/routes/otaRoutes');
// 웹 관련 라우트
const deviceRoutes = require('./src/routes/web/deviceRoutes');
const runRoutes = require('./src/routes/web/runRoutes');
const telemetryRoutes = require('./src/routes/web/telemetryRoutes');
const eventRoutes = require('./src/routes/web/eventRoutes');
const healthRoutes = require('./src/routes/web/healthRoutes');
const commandRoutes = require('./src/routes/web/commandRoutes');
const diagnosticRoutes = require('./src/routes/web/diagnosticRoutes');
const webAiResultRoutes = require('./src/routes/web/aiResultRoutes');
const aiPredictionRoutes = require('./src/routes/web/aiPredictionRoutes');
const webModelRoutes = require('./src/routes/web/modelRoutes');
const webOtaRoutes = require('./src/routes/web/otaRoutes');
const http = require('http');
const { initWebSocket } = require('./src/websocket/wsServer');
const { startDeviceStatusMonitor, stopDeviceStatusMonitor } = require('./src/websocket/deviceStatusMonitor');

const app = express();

app.use(express.json({ limit: '1mb' }));

app.use('/api/v1', aiDataRoutes);
app.use('/api/v1', aiResultRoutes);
app.use('/api/v1', modelRoutes);
app.use('/api/v1', otaRoutes);
// 웹 관련 라우트 등록
app.use('/api/v1', deviceRoutes);
app.use('/api/v1', runRoutes);
app.use('/api/v1', telemetryRoutes);
app.use('/api/v1', eventRoutes);
app.use('/api/v1', healthRoutes);
app.use('/api/v1', commandRoutes);
app.use('/api/v1', diagnosticRoutes);
app.use('/api/v1', webAiResultRoutes);
app.use('/api/v1', aiPredictionRoutes);
app.use('/api/v1', webModelRoutes);
app.use('/api/v1', webOtaRoutes);

const PORT = 3000;

// PostgreSQL 연결 확인 함수
async function checkDatabase() {
  try {
    await db.query('SELECT 1');
    console.log('[PostgreSQL] 연결 성공');
  } catch (err) {
    console.error('[PostgreSQL] 연결 실패:', err.message);
  }
}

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

// MQTT 연결 시작
startMqtt();

// PostgreSQL 연결 확인
checkDatabase();

// 30초마다 자동으로 미동기화 데이터 재동기화
// 기존 테스트 데이터 삭제 후 활성화
setInterval(runRetry, 30000);

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cellguard-gateway'
  });
});


const server = http.createServer(app);

// WebSocket 서버 초기화
const wss = initWebSocket(server);

server.listen(PORT, () => {
  console.log(
    `Server running at http://localhost:${PORT}`
  );

  console.log(
    `WebSocket running at ws://localhost:${PORT}/api/v1/ws`
  );

  startDeviceStatusMonitor();
});

server.on('close', () => {
  stopDeviceStatusMonitor();
  wss.close();
});