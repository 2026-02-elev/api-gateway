const express = require('express');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const schema = require('../../schemas/ai_result_v1.schema.json');
const { saveAiResult } = require('../db/aiResultRepository');
const { requireMLOpsToken } = require('../middleware/tokenAuth.js');
const { broadcast } = require('../websocket/wsServer');

const router = express.Router();

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const validate = ajv.compile(schema);

// 시작, 종료 시각 순서 확인
// 신뢰구간의 하한, 상한 순서 확인
function validateAiResultSemantics(data) {
  const { kind } = data.results;
  const result = data.results[kind];
  const errors = [];

  function checkTimeRange(item, path) {
    if (
      Date.parse(item.start_at) >
      Date.parse(item.end_at)
    ) {
      errors.push(`${path}: 시작 시각이 종료 시각보다 늦습니다.`);
    }
  }

  if (kind === 'degradation') {
    if (result.n_points < result.points.length) {
      errors.push('n_points가 points 개수보다 작습니다.');
    }

    checkTimeRange(result.latest, 'latest');

    result.points.forEach((point, index) => {
      checkTimeRange(point, `points[${index}]`);

      if (
        point.cell !== undefined &&
        point.cell !== result.cell
      ) {
        errors.push(`points[${index}]: cell이 일치하지 않습니다.`);
      }
    });
  }

  if (kind === 'rul') {
    const [lower, upper] = result.interval_95;

    if (lower > upper) {
      errors.push('interval_95의 하한이 상한보다 큽니다.');
    }
  }

  if (kind === 'anomaly') {
    if (!data.run_id) {
      errors.push('anomaly 결과에는 Gateway run_id가 필요합니다.');
    }

    if (result.n_segments < result.segments.length) {
      errors.push('n_segments가 segments 개수보다 작습니다.');
    }

    if (
      !result.truncated &&
      result.n_segments !== result.segments.length
    ) {
      errors.push('전체 의심 구간 개수가 일치하지 않습니다.');
    }

    result.segments.forEach((segment, index) => {
      checkTimeRange(segment, `segments[${index}]`);

      const sum = segment.cell_share.reduce(
        (total, value) => total + value, 0
      );

      // 소수점 반올림 오차 허용
      if (Math.abs(sum - 1) > 0.01) {
        errors.push(
          `segments[${index}]: cell_share 합이 1과 다릅니다.`
        );
      }
    });
  }

  return errors;
}

// AI 분석 결과 저장 API (POST /api/v1/ai/results)
router.post('/ai/results', requireMLOpsToken, async (req, res) => {
  const data = req.body;

  if (!validate(data)) {
    return res.status(400).json({
      error: 'AI 결과 JSON 형식이 올바르지 않습니다.',
      details: validate.errors
    });
  }

  const semanticErrors = validateAiResultSemantics(data);

  if (semanticErrors.length > 0) {
    return res.status(400).json({
      error: 'AI 분석 결과 값이 올바르지 않습니다.',
      details: semanticErrors
    });
  }

  try {
    const saved = await saveAiResult(data);

    if (!saved) {
      return res.status(200).json({
        message: '이미 저장된 AI 결과입니다.',
        result_id: data.result_id,
        created: false
      });
    }

    // WebSocket - 신규 AI 분석 결과 전달
    broadcast('ai_result', {
      result_id: saved.result_id,
      device_id: data.device_id,
      run_id: data.run_id ?? null,
      model_version: data.model_version,
      analyzed_at: data.analyzed_at,
      kind: data.results.kind
    });

    return res.status(201).json({
      message: 'AI 결과 저장 성공',
      result_id: saved.result_id,
      created: true
    });

  } catch (error) {
    console.error('[AI Result 저장 실패]', error);

    if (error.code === '23503') {
      return res.status(400).json({
        error: '등록되지 않은 device_id입니다.'
      });
    }

    return res.status(503).json({
      error: 'AI 결과 저장에 실패했습니다.'
    });
  }
});

module.exports = router;