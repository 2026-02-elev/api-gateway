// 웹 대시보드용 텔레메트리 조회 REST API

const express = require('express');

const {
  AVAILABLE_FIELDS,
  getRunTelemetry,
  getLatestTelemetry,
  getAggregateTelemetry
} = require('../../db/web/telemetryRepository');

const router = express.Router();

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const RESOLUTIONS = [
  'raw', '1s', '10s', '1m', '5m'
];

const AGGREGATIONS = [
  'mean', 'min', 'max', 'last'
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

function isIso(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/
      .test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

// 공통 조회 파라미터 검증
function parseOptions(query, defaultResolution = 'raw') {
  const {
    from,
    to,
    cell,
    fields,
    resolution = defaultResolution,
    agg = 'mean',
    include_missing = 'true',
    limit = '2000'
  } = query;

  if (
    (from !== undefined && !isIso(from)) ||
    (to !== undefined && !isIso(to)) ||
    (from && to && Date.parse(from) >= Date.parse(to)) ||
    !RESOLUTIONS.includes(resolution) ||
    !AGGREGATIONS.includes(agg) ||
    !['true', 'false'].includes(include_missing) ||
    typeof limit !== 'string' ||
    !/^\d+$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 20000
  ) {
    return null;
  }

  if (
    cell !== undefined &&
    !['1', '2', '3', '4'].includes(cell)
  ) {
    return null;
  }

  let selectedFields;

  if (fields !== undefined) {
    if (typeof fields !== 'string') return null;

    selectedFields = fields
      .split(',')
      .map(field => field.trim());

    if (
      selectedFields.some(field =>
        !AVAILABLE_FIELDS.includes(field)
      )
    ) {
      return null;
    }
  }

  return {
    from,
    to,
    cell: cell === undefined
      ? undefined
      : Number(cell),
    fields: selectedFields,
    resolution,
    agg,
    includeMissing: include_missing === 'true',
    limit: Number(limit)
  };
}

// run_id 검증
router.param('run_id', (req, res, next, runId) => {
  if (!ID.test(runId)) {
    return sendError(
      res, 400,
      'VALIDATION_ERROR',
      '실험 ID 형식이 올바르지 않습니다.'
    );
  }

  next();
});

// 1. 실험별 텔레메트리 조회
router.get('/runs/:run_id/telemetry',
  async (req, res) => {
    const options = parseOptions(req.query);

    if (!options) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '텔레메트리 조회 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getRunTelemetry(
        req.params.run_id,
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
        '[Web 텔레메트리 조회 실패]', error.name, error.message
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '텔레메트리 조회에 실패했습니다.'
      );
    }
  }
);

// 2. 실험별 최신 텔레메트리 조회
router.get('/runs/:run_id/telemetry/latest',
  async (req, res) => {
    try {
      const result = await getLatestTelemetry(
        req.params.run_id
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
        '[Web 최신 텔레메트리 조회 실패]', error.name, error.message
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '최신 텔레메트리 조회에 실패했습니다.'
      );
    }
  }
);

// 3. 텔레메트리 집계 조회
router.get('/telemetry/aggregate',
  async (req, res) => {
    const { device_id, pack_id } = req.query;

    const options = parseOptions(req.query, '1m');

    const invalidId = [device_id, pack_id]
      .some(value =>
        value !== undefined &&
        (typeof value !== 'string' ||
          !ID.test(value))
      );

    if (
      !options ||
      invalidId ||
      (!device_id && !pack_id) ||
      !options.from ||
      !options.to ||
      options.resolution === 'raw'
    ) {
      return sendError(
        res, 400,
        'VALIDATION_ERROR',
        '텔레메트리 집계 조건이 올바르지 않습니다.'
      );
    }

    try {
      const result = await getAggregateTelemetry({
        deviceId: device_id,
        packId: pack_id,
        ...options
      });

      return res.json(result);

    } catch (error) {
      console.error(
        '[Web 텔레메트리 집계 실패]', error.name, error.message
      );

      return sendError(
        res, 503,
        'UPSTREAM_UNAVAILABLE',
        '텔레메트리 집계에 실패했습니다.'
      );
    }
  }
);

module.exports = router;
