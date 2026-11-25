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


// AI 분석 결과 저장 API (POST /api/v1/ai/results)
router.post('/ai/results', requireMLOpsToken, async (req, res) => {
  const data = req.body;

  if (!validate(data)) {
    return res.status(400).json({
      error: 'AI 결과 JSON 형식이 올바르지 않습니다.',
      details: validate.errors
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
      kind: data.kind ?? null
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