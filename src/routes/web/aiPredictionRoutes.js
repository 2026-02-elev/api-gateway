// 웹 대시보드용 엣지 AI 판정 이력 조회 API

const express = require('express');

const {
  getDeviceAiPredictions,
  getRunAiPredictions
} = require('../../db/web/aiPredictionRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const MODEL_NAMES = [
  'residual',
  'fault_classifier',
  'load_classifier'
];

const FAULT_TYPES = [
  'NONE',
  'ESR',
  'LEAK',
  'HEAT',
  'SENSOR',
  'UART',
  'I2C',
  'ANOMALY'
];

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: {
      code,
      message,
      detail: {}
    }
  });
}

// 시간 형식 검증
function isIso(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/
      .test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

// 조회 파라미터 검증
function parseOptions(query) {
  const {
    model_name,
    model_version,
    is_anomaly,
    predicted_fault_type,
    from,
    to,
    include_payload = 'false',
    offset = '0',
    limit = '100'
  } = query;

  if (
    (model_name !== undefined &&
      !MODEL_NAMES.includes(model_name)) ||

    (model_version !== undefined &&
      (typeof model_version !== 'string' ||
        !ID.test(model_version))) ||

    (is_anomaly !== undefined &&
      !['true', 'false'].includes(is_anomaly)) ||

    (predicted_fault_type !== undefined &&
      !FAULT_TYPES.includes(predicted_fault_type)) ||

    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||

    (from && to &&
      Date.parse(from) > Date.parse(to)) ||

    !['true', 'false'].includes(include_payload) ||

    typeof offset !== 'string' ||
    typeof limit !== 'string' ||
    !/^\d+$/.test(offset) ||
    !/^\d+$/.test(limit) ||
    !Number.isSafeInteger(Number(offset)) ||
    Number(offset) < 0 ||
    Number(limit) < 1 ||
    Number(limit) > 1000
  ) {
    return null;
  }

  return {
    modelName: model_name,
    modelVersion: model_version,

    isAnomaly: is_anomaly === undefined
      ? undefined
      : is_anomaly === 'true',

    predictedFaultType: predicted_fault_type,
    from,
    to,
    includePayload: include_payload === 'true',
    offset: Number(offset),
    limit: Number(limit)
  };
}

// 1. 장비별 엣지 AI 판정 이력 조회
router.get('/devices/:device_id/ai-predictions',
  async (req, res) => {
    const { device_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(device_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'AI 판정 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDeviceAiPredictions(
        device_id,
        options
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 장비입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 장비별 AI 판정 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        'AI 판정 이력 조회에 실패했습니다.'
      );
    }
  }
);

// 2. 실험별 엣지 AI 판정 이력 조회
router.get('/runs/:run_id/ai-predictions',
  async (req, res) => {
    const { run_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(run_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'AI 판정 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getRunAiPredictions(
        run_id,
        options
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 실험입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 실험별 AI 판정 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '실험별 AI 판정 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
