// 웹 대시보드용 자가진단 조회 REST API

const express = require('express');

const {
  getDeviceHealthReports,
  getHealthReportByHash,
  getRunHealthReports
} = require('../../db/web/healthRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const HASH = /^[a-f0-9]{64}$/i;

const RESULTS = ['PASS', 'WARN', 'FAIL'];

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
    result,
    from,
    to,
    offset = '0',
    limit = '100'
  } = query;

  if (
    (result !== undefined &&
      !RESULTS.includes(result)) ||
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
    result,
    from,
    to,
    offset: Number(offset),
    limit: Number(limit)
  };
}

// 1. 장비별 자가진단 이력 조회
router.get('/devices/:device_id/health-reports',
  async (req, res) => {
    const { device_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(device_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '자가진단 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getDeviceHealthReports(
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
        '[Web 장비별 자가진단 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '자가진단 이력 조회에 실패했습니다.'
      );
    }
  }
);

// 2. 자가진단 상세 조회
router.get('/health-reports/:report_hash',
  async (req, res) => {
    const { report_hash } = req.params;

    if (!HASH.test(report_hash)) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '자가진단 해시 형식이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getHealthReportByHash(
        report_hash.toLowerCase()
      );

      if (!result) {
        return sendError(
          res, 404,
          'NOT_FOUND',
          '존재하지 않는 자가진단 결과입니다.'
        );
      }

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 자가진단 상세 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '자가진단 상세 조회에 실패했습니다.'
      );
    }
  }
);

// 3. 실험별 자가진단 이력 조회
router.get('/runs/:run_id/health-reports',
  async (req, res) => {
    const { run_id } = req.params;
    const options = parseOptions(req.query);

    if (!ID.test(run_id) || !options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '자가진단 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getRunHealthReports(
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
        '[Web 실험별 자가진단 조회 실패]', error
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '실험별 자가진단 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
