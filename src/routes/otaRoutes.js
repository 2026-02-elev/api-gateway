const express = require('express');
const { 
  getLatestModel,
  getModelByVersion
} = require('../db/modelRepository');
const { saveOtaDeployment } = require('../db/otaDeploymentRepository');


const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const deploymentSchema = require('../../schemas/ota_deployment_v1.schema.json');

const router = express.Router();

const ajv = new Ajv2020({
  allErrors: true,
  strict: false,
});

addFormats(ajv);

const validateDeployment = ajv.compile(deploymentSchema);

// 새 모델 버전 조회 API (GET /api/v1/ota/latest)
// 현재 버전과 최신 등록 모델 버전이 다르면 업데이트가 필요하다고 판단
// 예전 버전이 나중에 등록되면 다운그레이드 될 수 있음
// 배포 대상 버전을 별도 지정하도록 수정 예정
router.get('/ota/latest', async (req, res) => {
  try {
    const { current_version, model_name } = req.query;

    const allowedModelNames = [
      'residual',
      'fault_classifier',
      'load_classifier',
    ];

    if (!allowedModelNames.includes(model_name)) {
      return res.status(400).json({
        error: 'model_name이 필요하거나 올바르지 않습니다.',
      });
    }

    if (
      typeof current_version !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(current_version)
    ) {
      return res.status(400).json({
        error: 'current_version이 필요하거나 형식이 올바르지 않습니다.',
      });
    }

    const latestModel = await getLatestModel(model_name);

    if (!latestModel) {
      return res.status(404).json({
        error: '등록된 모델이 없습니다.',
      });
    }

    const updateAvailable =
      current_version !== latestModel.model_version;

    return res.status(200).json({
      model_name,
      update_available: updateAvailable,
      current_version,
      latest_model: updateAvailable
        ? {
            model_name: latestModel.model_name,
            model_version: latestModel.model_version,
            sha256_hex: latestModel.sha256_hex,
            size_bytes: Number(latestModel.size_bytes),
            download_url:
              `/api/v1/ota/models/${encodeURIComponent(latestModel.model_version)}/download`,
          }
        : null,
    });

  } catch (error) {
    console.error('[OTA 버전 확인 실패]', error);

    return res.status(503).json({
      error: '최신 모델 버전 확인에 실패했습니다.',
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

    // 엣지가 무결성을 확인할 수 있도록 헤더 제공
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
router.post('/ota/deployments', async (req, res) => {
  const data = req.body;

  // JSON 스키마 검증
  if (!validateDeployment(data)) {
    return res.status(400).json({
      error: 'OTA 적용 결과 JSON 형식이 올바르지 않습니다.',
      details: validateDeployment.errors,
    });
  }

  try {
    const saved = await saveOtaDeployment(data);

    if (!saved) {
      return res.status(200).json({
        message: '이미 저장된 OTA 적용 결과입니다.',
        deployment_id: data.deployment_id,
        created: false,
      });
    }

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