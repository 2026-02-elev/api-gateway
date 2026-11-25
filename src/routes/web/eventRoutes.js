// 웹 대시보드용 고장 및 보호 이벤트 조회 REST API

const express = require('express');

const {
  getEvents,
  getRunTimeline
} = require('../../db/web/eventRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const EVENT_TYPES = [
  'REQUESTED',
  'COMMANDED',
  'APPLIED',
  'OBSERVABLE',
  'RELEASED',
  'TRIPPED',
  'RESET',
  'BOOT',
  'FAULT_REJECTED'
];

const FAULT_TYPES = [
  'NONE',
  'ESR',
  'LEAK',
  'HEAT',
  'SENSOR',
  'UART',
  'I2C'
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

// CSV 형식 필터 검증
function parseCsv(value, allowedValues) {
  if (value === undefined) return undefined;

  if (typeof value !== 'string') return null;

  const values = value
    .split(',')
    .map(item => item.trim());

  if (
    values.some(item =>
      !allowedValues.includes(item)
    )
  ) {
    return null;
  }

  return [...new Set(values)];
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

// 1. 고장 및 보호 이벤트 목록 조회
// GET /api/v1/events
router.get('/events', async (req, res) => {
  const {
    run_id,
    device_id,
    event_type,
    fault_type,
    cell_id,
    from,
    to,
    include_payload = 'false'
  } = req.query;

  const pagination = getPagination(req.query);

  const eventTypes = parseCsv(
    event_type, EVENT_TYPES
  );

  const faultTypes = parseCsv(
    fault_type, FAULT_TYPES
  );

  const invalidId = [run_id, device_id]
    .some(value =>
      value !== undefined &&
      (typeof value !== 'string' ||
        !ID.test(value))
    );

  if (
    !pagination ||
    invalidId ||
    eventTypes === null ||
    faultTypes === null ||
    (cell_id !== undefined &&
      !['1', '2', '3', '4'].includes(cell_id)) ||
    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||
    (from && to &&
      Date.parse(from) > Date.parse(to)) ||
    !['true', 'false'].includes(include_payload)
  ) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      '이벤트 조회 조건이 올바르지 않습니다.'
    );
  }

  try {
    const result = await getEvents({
      runId: run_id,
      deviceId: device_id,
      eventTypes,
      faultTypes,
      cellId: cell_id === undefined
        ? undefined
        : Number(cell_id),
      from,
      to,
      includePayload: include_payload === 'true',
      ...pagination
    });

    return res.json(result);

  } catch (error) {
    console.error(
      '[Web 이벤트 목록 조회 실패]', error
    );

    return sendError(
      res,
      503,
      'UPSTREAM_UNAVAILABLE',
      '이벤트 목록 조회에 실패했습니다.'
    );
  }
});

// 2. 실험별 이벤트 타임라인 조회
// GET /api/v1/runs/{run_id}/timeline
router.get('/runs/:run_id/timeline',
  async (req, res) => {
    const { run_id } = req.params;

    if (!ID.test(run_id)) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        '실험 ID 형식이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getRunTimeline(run_id);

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
      console.error(
        '[Web 타임라인 조회 실패]', error
      );

      return sendError(
        res,
        503,
        'UPSTREAM_UNAVAILABLE',
        '실험 타임라인 조회에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
