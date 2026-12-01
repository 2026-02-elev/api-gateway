const express = require('express');
const { 
  getModelByVersion,
  setDeploymentTarget,
  getDeploymentTarget,
} = require('../db/modelRepository');
const { saveOtaDeployment } = require('../db/otaDeploymentRepository');
const { requireMLOpsToken, requireEdgeToken } = require('../middleware/tokenAuth.js');
const { broadcast } = require('../websocket/wsServer');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const deploymentSchema = require('../../schemas/ota_deployment_v1.schema.json');

const router = express.Router();

const ALLOWED_MODEL_NAMES = [
  'residual',
  'fault_classifier',
  'load_classifier',
];

const MODEL_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const ajv = new Ajv2020({
  allErrors: true,
  strict: false,
});

addFormats(ajv);

const validateDeployment = ajv.compile(deploymentSchema);

// 배포 대상 모델 버전 지정 및 롤백 (PUT /api/v1/ota/targets/:model_name)
router.put('/ota/targets/:model_name', requireMLOpsToken, async (req, res) => {
  const { model_name } = req.params;
  const { model_version } = req.body ?? {};

  if (!ALLOWED_MODEL_NAMES.includes(model_name)) {
    return res.status(400).json({
      error: 'model_name이 올바르지 않습니다.',
    });
  }

  if (
    typeof model_version !== 'string' ||
    !MODEL_VERSION_PATTERN.test(model_version)
  ) {
    return res.status(400).json({
      error: 'model_version이 필요하거나 형식이 올바르지 않습니다.',
    });
  }

  try {
    const target = await setDeploymentTarget(
      model_name,
      model_version
    );

    if (!target) {
      return res.status(404).json({
        error: '해당 종류와 버전의 등록된 모델이 없습니다.',
      });
    }

    return res.status(200).json({
      message: '배포 대상 모델 설정 성공',
      model_name: target.model_name,
      model_version: target.model_version,
      updated_at: target.updated_at,
    });

  } catch (error) {
    console.error('[OTA 배포 대상 설정 실패]', error);

    return res.status(503).json({
      error: '배포 대상 모델 설정에 실패했습니다.',
    });
  }
});

// 배포 대상 모델 조회 API (GET /api/v1/ota/targets/:model_name)
// 엣지의 현재 모델 버전과 배포 대상 버전을 비교하여 업데이트 여부 판단
router.get('/ota/targets/:model_name', async (req, res) => {
  try {
    const { model_name } = req.params;
    const { current_version } = req.query;

    // 모델 종류 검증
    const allowedModelNames = [
      'residual',
      'fault_classifier',
      'load_classifier',
    ];

    if (!ALLOWED_MODEL_NAMES.includes(model_name)) {
      return res.status(400).json({
        error: 'model_name이 올바르지 않습니다.',
      });
    }

    // 현재 버전 형식 검증
    if (
      typeof current_version !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(current_version)
    ) {
      return res.status(400).json({
        error: 'current_version이 필요하거나 형식이 올바르지 않습니다.',
      });
    }

    // PostgreSQL에서 지정된 배포 대상 모델 조회
    const targetModel = await getDeploymentTarget(model_name);

    if (!targetModel) {
      return res.status(404).json({
        error: '배포 대상 모델이 지정되지 않았습니다.',
      });
    }

    // 현재 설치 버전과 배포 대상 버전 비교
    const updateAvailable =
      current_version !== targetModel.model_version;

    return res.status(200).json({
      model_name,
      update_available: updateAvailable,
      current_version,
      target_model: updateAvailable
        ? {
            model_version: targetModel.model_version,
            sha256_hex: targetModel.sha256_hex.trim(),
            size_bytes: Number(targetModel.size_bytes),
            download_url:
              `/api/v1/ota/models/${encodeURIComponent(targetModel.model_version)}/download`,
            // 모델 등록 때 MLOps 가 보낸 JSON (metrics, gate_passed, package_sha256 등) — 계약 A 추가 필드
            metadata: targetModel.metadata ?? {},
          }
        : null,
    });

  } catch (error) {
    console.error('[OTA 배포 대상 조회 실패]', error);

    return res.status(503).json({
      error: '배포 대상 모델 조회에 실패했습니다.',
    });
  }
});

// OTA 새 모델 파일 다운로드 API (GET /api/v1/ota/models/:model_version/download)
router.get('/ota/models/:id/download', async (req, res) => {
  try {
    const modelVersion = req.params.id;

    // 모델 버전 형식 검증
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(modelVersion)) {
      return res.status(400).json({
        error: '모델 버전 형식이 올바르지 않습니다.',
      });
    }

    // PostgreSQL에서 모델 조회
    const model = await getModelByVersion(modelVersion);

    if (!model) {
      return res.status(404).json({
        error: '등록되지 않은 모델 버전입니다.',
      });
    }

    // ④번 모델 등록 API에서 사용한 저장 경로와 동일
    const storageRoot = path.resolve(
      process.env.MODEL_STORAGE_DIR || './storage'
    );

    const modelsDir = path.join(storageRoot, 'models');

    // DB 경로를 그대로 사용하지 않고 파일명만 추출
    const storedFilename = path.basename(model.storage_uri);
    const filePath = path.join(modelsDir, storedFilename);

    // 파일 존재 여부 확인
    let stat;

    try {
      stat = await fs.promises.stat(filePath);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return res.status(404).json({
          error: '모델 파일이 서버에 존재하지 않습니다.',
        });
      }
      throw error;
    }

    if (!stat.isFile()) {
      return res.status(404).json({
        error: '모델 파일이 올바르지 않습니다.',
      });
    }

    // 파일 무결성 검증
    const hash = crypto.createHash('sha256');

    for await (const chunk of fs.createReadStream(filePath)) {
      hash.update(chunk);
    }

    const actualSha256 = hash.digest('hex');

    if (
      actualSha256 !== model.sha256_hex.trim() ||
      stat.size !== Number(model.size_bytes)
    ) {
      console.error('[OTA] 모델 파일 무결성 검증 실패:', modelVersion);

      return res.status(409).json({
        error: '모델 파일 무결성 검증에 실패했습니다.',
      });
    }

    // 엣지가 모델 종류와 무결성을 확인할 수 있도록 헤더 제공
    res.setHeader('X-Model-Name', model.model_name);
    res.setHeader('X-Model-Version', model.model_version);
    res.setHeader('X-Model-SHA256', actualSha256);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');

    // 모델 파일 다운로드
    return res.download(filePath, model.filename, (error) => {
      if (error) {
        console.error('[OTA 모델 다운로드 실패]', error);

        if (!res.headersSent) {
          res.status(500).json({
            error: '모델 파일 다운로드에 실패했습니다.',
          });
        }
      }
    });

  } catch (error) {
    console.error('[OTA 모델 조회 실패]', error);

    if (!res.headersSent) {
      return res.status(503).json({
        error: '모델 다운로드 요청을 처리하지 못했습니다.',
      });
    }
  }
});


// OTA 모델 적용 결과 보고 API (POST /api/v1/ota/deployments)
router.post('/ota/deployments', requireEdgeToken,async (req, res) => {
  const data = req.body;

  // JSON 스키마 검증
  if (!validateDeployment(data)) {
    return res.status(400).json({
      error: 'OTA 적용 결과 JSON 형식이 올바르지 않습니다.',
      details: validateDeployment.errors,
    });
  }

  try {
    // 등록된 모델 버전 조회
    const model = await getModelByVersion(data.model_version);

    if (!model) {
      return res.status(400).json({
        error: '등록되지 않은 model_version입니다.',
      });
    }

    // 요청한 모델 종류와 DB의 실제 모델 종류 비교
    if (model.model_name !== data.model_name) {
      return res.status(400).json({
        error: 'model_name과 model_version이 일치하지 않습니다.',
      });
    }

    const saved = await saveOtaDeployment(data);

    if (!saved) {
      return res.status(200).json({
        message: '이미 저장된 OTA 적용 결과입니다.',
        deployment_id: data.deployment_id,
        created: false,
      });
    }

    // WebSocket - OTA 적용 결과 전달
    broadcast('ota_status', {
      deployment_id: req.body.deployment_id,
      device_id: req.body.device_id,
      model_name: req.body.model_name,
      model_version: req.body.model_version,
      previous_version: req.body.previous_version ?? null,
      status: req.body.status,
      deployed_at: req.body.deployed_at,
      error_message: req.body.error_message ?? null
    });

    return res.status(201).json({
      message: 'OTA 적용 결과 저장 성공',
      deployment_id: saved.deployment_id,
      created: true,
    });

  } catch (error) {
    console.error('[OTA 결과 저장 실패]', error);

    if (error.code === '23503') {
      return res.status(400).json({
        error: '등록되지 않은 device_id 또는 model_version입니다.',
      });
    }

    return res.status(503).json({
      error: 'OTA 적용 결과 저장에 실패했습니다.',
    });
  }
});

module.exports = router;