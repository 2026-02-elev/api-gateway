// 웹 대시보드용 진단 로그 조회 REST API

const express = require('express');

const {
  getDeviceDiagnostics,
  getDiagnosticByHash
} = require('../../db/web/diagnosticRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/i;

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
    kind,
    run_id,
    from,
    to,
    offset = '0',
    limit = '100'
  } = query;

  if (
    (kind !== undefined &&
      (typeof kind !== 'string' ||
        !kind.trim() ||
        kind.length > 128)) ||
    (run_id !== undefined &&
      (typeof run_id !== 'string' ||
        !ID.test(run_id))) ||
    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||
    (from && to &&
      Date.parse(from) > Date.parse(to)) ||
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
    kind,
    runId: run_id,
    from,
    to,
    offset: Number(offset),
    limit: Number(limit)
  };
}

// 1. 장비별 진단 로그 이력 조회
router.get('/devices/:device_id/diagnostics',
  async (req, res) => {
    const { device_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(device_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '진단 로그 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDeviceDiagnostics(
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
        '[Web 진단 로그 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '진단 로그 조회에 실패했습니다.'
      );
    }
  }
);

// 2. 진단 로그 상세 조회
router.get('/diagnostics/:diagnostic_hash',
  async (req, res) => {
    const { diagnostic_hash } = req.params;

    if (!HASH.test(diagnostic_hash)) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '진단 로그 해시 형식이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDiagnosticByHash(
        diagnostic_hash.toLowerCase()
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 진단 로그입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 진단 로그 상세 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '진단 로그 상세 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
