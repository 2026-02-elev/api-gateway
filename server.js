const express = require('express');
const { startMqtt } = require('./src/mqtt/mqttClient');

const app = express();
const PORT = 3000;

// MQTT 연결 시작
startMqtt();

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'cellguard-gateway'
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});