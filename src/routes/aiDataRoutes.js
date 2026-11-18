const express = require('express');
const { getTelemetryForAi } = require('../db/influxTelemetryRepository');
const { getDataset } = require('../db/datasetRepository');

const router = express.Router();
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

// 서버 AI 분석, 예측용 센서 시계열 데이터 조회 API (GET /api/v1/telemetry)
router.get('/telemetry', async (req, res) => {
  const { device_id, run_id, start, end } = req.query;

  const limit = req.query.limit === undefined
    ? 100
    : Number(req.query.limit);

  const isIso = value =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));

  if (
    !isIso(start) ||
    !isIso(end) ||
    Date.parse(start) >= Date.parse(end) ||
    (device_id !== undefined &&
      (typeof device_id !== 'string' || !ID.test(device_id))) ||
    (run_id !== undefined &&
      (typeof run_id !== 'string' || !ID.test(run_id))) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    return res.status(400).json({
      error: '잘못된 조회 조건입니다. start/end(ISO8601), limit(1~1000), device_id/run_id를 확인하세요.'
    });
  }

  try {
    const data = await getTelemetryForAi({
      deviceId: device_id,
      runId: run_id,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      limit,
    });

    return res.json({
      count: data.length,
      data
    });
  } catch (error) {
    console.error('[AI Telemetry 조회 실패]', error);

    return res.status(503).json({
      error: 'Telemetry 조회에 실패했습니다.'
    });
  }
});

module.exports = router;


// AI/MLOps 재학습용 원본 데이터 추출 (GET /api/v1/datasets/export)
router.get('/datasets/export', async (req, res) => {
  const { device_id, run_id, start, end } = req.query;
  const limit = req.query.limit === undefined
    ? 1000
    : Number(req.query.limit);

  const isIso = value =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));

  if (
    !isIso(start) ||
    !isIso(end) ||
    Date.parse(start) >= Date.parse(end) ||
    (device_id !== undefined &&
      (typeof device_id !== 'string' || !ID.test(device_id))) ||
    (run_id !== undefined &&
      (typeof run_id !== 'string' || !ID.test(run_id))) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10000
  ) {
    return res.status(400).json({
      error: 'start/end, device_id, run_id, limit(1~10000)을 확인하세요.'
    });
  }

  try {
    const data = await getDataset({
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      deviceId: device_id,
      runId: run_id,
      limit,
    });

    return res.json({
      schema_version: 'cellguard_dataset_export_v1',
      label_included: false,
      counts: {
        telemetry: data.samples.length,
        runs: data.runs.length,
        fault_events: data.fault_events.length,
      },
      data,
    });
  } catch (error) {
    console.error('[Dataset Export 조회 실패]', error);

    return res.status(503).json({
      error: '데이터셋 조회에 실패했습니다.'
    });
  }
});