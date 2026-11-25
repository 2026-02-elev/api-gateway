// 웹 대시보드용 서버 AI 분석 결과 조회 API

const express = require('express');

const {
  getDeviceAiResults,
  getRunAiResults,
  getAiResultById
} = require('../../db/web/aiResultRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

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
    model_version,
    from,
    to,
    include_payload = 'false',
    offset = '0',
    limit = '100'
  } = query;

  if (
    (model_version !== undefined &&
      (typeof model_version !== 'string' ||
        !ID.test(model_version))) ||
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
    modelVersion: model_version,
    from,
    to,
    includePayload: include_payload === 'true',
    offset: Number(offset),
    limit: Number(limit)
  };
}

// 1. 장비별 AI 분석 이력 조회
router.get('/devices/:device_id/ai-results',
  async (req, res) => {
    const { device_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(device_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'AI 분석 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDeviceAiResults(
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
        '[Web 장비별 AI 분석 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        'AI 분석 이력 조회에 실패했습니다.'
      );
    }
  }
);

// 2. 실험별 AI 분석 이력 조회
router.get('/runs/:run_id/ai-results',
  async (req, res) => {
    const { run_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(run_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'AI 분석 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getRunAiResults(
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
        '[Web 실험별 AI 분석 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '실험별 AI 분석 조회에 실패했습니다.'
      );
    }
  }
);

// 3. AI 분석 결과 상세 조회
router.get('/ai-results/:result_id',
  async (req, res) => {
    const { result_id } = req.params;

    if (!ID.test(result_id)) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        'AI 분석 결과 ID 형식이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getAiResultById(
        result_id
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 AI 분석 결과입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web AI 분석 상세 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        'AI 분석 상세 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
