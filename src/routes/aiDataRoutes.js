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


/**
 * AI 학습용 데이터 내보내기 API
 * GET /api/v1/datasets/export
 *
 * 동작 과정
 * 1. start, end, limit 파라미터를 받아 조회 범위를 설정한다.
 * 2. PostgreSQL에서 해당 기간의 telemetry 데이터를 조회한다.
 * 3. 조회된 telemetry의 run_id를 기준으로 실험 정보(runs),
 *    고장 이벤트(fault_events), 진단 기록(diagnostics)을 조회한다.
 * 4. 조회 결과와 데이터별 건수(counts)를 JSON으로 반환한다.
 *
 * 반환 데이터
 * - samples: 센서 측정 데이터
 * - runs: 실험 정보
 * - fault_events: 고장 발생 기록
 * - diagnostics: CGP 부하 중 전압 측정 및 phase 완료·중단 기록
 * - ai_predictions: 엣지 AI 판정 (ai_prediction_v1)
 * - ai_results: 서버 AI 결과 (ai_result_v1)
 *
 * 인증: MLOps 토큰(MLOPS_API_TOKEN) 또는 관리자 JWT (src/middleware/auth.js)
 *
 * 주의사항
 * - telemetry가 없는 run의 진단 기록은 반환하지 않는다.
 * - diagnostics도 요청한 시간 범위 내의 기록만 반환한다.
 * - AI 학습용 라벨은 별도로 포함하지 않는다.
 */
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
        diagnostics: data.diagnostics.length,
        ai_predictions: data.ai_predictions.length,
        ai_results: data.ai_results.length,
      },
      data,
    });
  } catch (error) {
    console.error('[Dataset Export 조회 실패]', error.message);

    return res.status(503).json({
      error: '데이터셋 조회에 실패했습니다.'
    });
  }
});