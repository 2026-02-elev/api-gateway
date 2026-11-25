// 웹 대시보드용 실험(Run) 조회 REST API


const express = require('express');

const {
  getRuns,
  getRunById,
  getRunSummary
} = require('../../db/web/runRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const RUN_STATUS = [
  'OPEN',
  'FINISHED',
  'ABORTED'
];

// 공통 오류 응답
function sendError(res, status, code, message, detail = {}) {
  return res.status(status).json({
    error: {
      code,
      message,
      detail
    }
  });
}

// 페이징 검증
function getPagination(query) {
  const rawOffset = query.offset ?? '0';
  const rawLimit = query.limit ?? '100';

  if (
    typeof rawOffset !== 'string' ||
    typeof rawLimit !== 'string' ||
    !/^\d+$/.test(rawOffset) ||
    !/^\d+$/.test(rawLimit)
  ) {
    return null;
  }

  const offset = Number(rawOffset);
  const limit = Number(rawLimit);

  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    return null;
  }

  return { offset, limit };
}

// 시간 형식 검증
function isIso(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

// 1. 전체 실험 목록 조회
// GET /api/v1/runs
router.get('/runs', async (req, res) => {
  const {
    device_id,
    pack_id,
    scenario_id,
    status,
    from,
    to
  } = req.query;

  const pagination = getPagination(req.query);

  const invalidId = [
    device_id,
    pack_id,
    scenario_id
  ].some(value =>
    value !== undefined &&
    (typeof value !== 'string' || !ID.test(value))
  );

  if (
    !pagination ||
    invalidId ||
    (status !== undefined && !RUN_STATUS.includes(status)) ||
    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||
    (from && to && Date.parse(from) > Date.parse(to))
  ) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      '실험 조회 조건이 올바르지 않습니다.'
    );
  }

  try {
    const result = await getRuns({
      deviceId: device_id,
      packId: pack_id,
      scenarioId: scenario_id,
      status,
      from,
      to,
      ...pagination
    });

    return res.json(result);

  } catch (error) {
    console.error('[Web 실험 목록 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '실험 목록 조회에 실패했습니다.'
    );
  }
});

// 실험 ID 공통 검증
router.param('run_id', (req, res, next, runId) => {
  if (!ID.test(runId)) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      '실험 ID 형식이 올바르지 않습니다.',
      { field: 'run_id' }
    );
  }

  next();
});

// 2. 실험 상세 조회
// GET /api/v1/runs/{run_id}
router.get('/runs/:run_id', async (req, res) => {
  const { run_id } = req.params;

  try {
    const result = await getRunById(run_id);

    if (!result) {
      return sendError(
        res,
        404,
        'NOT_FOUND',
        '존재하지 않는 실험입니다.'
      );
    }

    return res.json(result);

  } catch (error) {
    console.error('[Web 실험 상세 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '실험 상세 조회에 실패했습니다.'
    );
  }
});

// 3. 실험 요약 조회
// GET /api/v1/runs/{run_id}/summary
router.get('/runs/:run_id/summary', async (req, res) => {
  const { run_id } = req.params;

  try {
    const result = await getRunSummary(run_id);

    if (!result) {
      return sendError(
        res,
        404,
        'NOT_FOUND',
        '존재하지 않는 실험입니다.'
      );
    }

    return res.json(result);

  } catch (error) {
    console.error('[Web 실험 요약 조회 실패]', error);

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '실험 요약 조회에 실패했습니다.'
    );
  }
});

module.exports = router;
