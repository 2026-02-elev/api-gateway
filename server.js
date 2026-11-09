const express = require('express');
const { startMqtt } = require('./src/mqtt/mqttClient');
const db = require('./src/db/postgres');

const app = express();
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

// MQTT 연결 시작
startMqtt();

// PostgreSQL 연결 확인
checkDatabase();

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cellguard-gateway'
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});