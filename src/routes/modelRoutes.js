const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const { createReadStream } = require('fs');
const { saveModel } = require('../db/modelRepository');
const { requireMLOpsToken } = require('../middleware/tokenAuth.js');

const router = express.Router();

const storageRoot = path.resolve(
  process.env.MODEL_STORAGE_DIR || './storage'
);

const tempDir = path.join(storageRoot, 'tmp');
const modelDir = path.join(storageRoot, 'models');

const upload = multer({
  dest: tempDir,
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 1,
    fields: 3,
  },
});

async function calculateSha256(filePath) {
  const hash = crypto.createHash('sha256');

  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}

async function registerModel(req, res) {
  const file = req.file;
  let finalPath;

  try {
    if (!file) {
      return res.status(400).json({
        error: 'model 파일이 필요합니다.',
      });
    }

    const version = req.body.model_version;

    const modelName = req.body.model_name;

    const allowedModelNames = [
      'residual',
      'fault_classifier',
      'load_classifier',
    ];

    if (!allowedModelNames.includes(modelName)) {
      return res.status(400).json({
        error: 'model_name이 올바르지 않습니다.',
      });
    }

    if (
      typeof version !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(version)
    ) {
      return res.status(400).json({
        error: 'model_version 형식이 올바르지 않습니다.',
      });
    }

    let metadata = {};

    if (req.body.metadata !== undefined) {
      try {
        metadata = JSON.parse(req.body.metadata);
      } catch {
        return res.status(400).json({
          error: 'metadata는 올바른 JSON이어야 합니다.',
        });
      }
    }

    if (
      !metadata ||
      typeof metadata !== 'object' ||
      Array.isArray(metadata)
    ) {
      return res.status(400).json({
        error: 'metadata는 JSON 객체여야 합니다.',
      });
    }

    const sha256 = await calculateSha256(file.path);

    // 모델 확장자는 유지하되, 파일명은 서버에서 생성
    const ext = path.extname(file.originalname).toLowerCase();

    const allowedExtensions = [
      '.onnx',
      '.tflite',
      '.pt',
      '.pth',
      '.bin',
      // MLOps OTA 패키지(cellguard_ota_zip)와 모델 파라미터 (계약 A)
      '.zip',
      '.json',
      '.npz',
      '.npy',
    ];

    if (!allowedExtensions.includes(ext)) {
      return res.status(400).json({
        error: '지원하지 않는 모델 파일 확장자입니다.',
      });
    }

    await fs.mkdir(modelDir, { recursive: true });

    const filename = `${crypto.randomUUID()}${ext}`;
    finalPath = path.join(modelDir, filename);

    // 덮어쓰기 없이 모델 파일 저장
    await fs.copyFile(file.path, finalPath, 1);

    const saved = await saveModel({
      model_version: version,
      model_name: modelName,
      filename: file.originalname,
      storage_uri: `models/${filename}`,
      sha256_hex: sha256,
      size_bytes: file.size,
      metadata,
    });

    if (!saved) {
      await fs.unlink(finalPath);
      finalPath = null;

      return res.status(409).json({
        error: '이미 등록된 모델 버전입니다.',
      });
    }

    return res.status(201).json({
      message: '모델 등록 성공',
      model: saved,
    });

  } catch (error) {
    console.error('[Model 등록 실패]', error);

    if (finalPath) {
      await fs.unlink(finalPath).catch(() => {});
    }

    return res.status(503).json({
      error: '모델 등록에 실패했습니다.',
    });

  } finally {
    if (file?.path) {
      await fs.unlink(file.path).catch(() => {});
    }
  }
}

// AI 모델 등록 API (POST /api/v1/models)
router.post(
  '/models',
  requireMLOpsToken,
  async (req, res, next) => {
    try {
      await fs.mkdir(tempDir, { recursive: true });
      next();
    } catch (error) {
        console.error('[모델 등록 실패]', error);

        return res.status(503).json({
          error: '모델 등록에 실패했습니다.'
        });
    }
  },
  (req, res, next) => {
    upload.single('model')(req, res, error => {
      if (error instanceof multer.MulterError) {
        return res.status(400).json({
          error: error.message,
        });
      }

      if (error) return next(error);
      next();
    });
  },
  registerModel
);

module.exports = router;