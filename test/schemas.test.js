// JSON Schema (계약 B·C) 검증 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validatePrediction = ajv.compile(require('../schemas/ai_prediction_v1.schema.json'));
const validateSample = ajv.compile(require('../schemas/normalized_sample_v1.schema.json'));

function prediction(overrides = {}) {
  return {
    schema_version: 'ai_prediction_v1',
    prediction_id: 'pred-test-001',
    device_id: 'device001',
    run_id: 'run-001',
    predicted_at: '2026-11-18T06:00:00Z',
    model_name: 'fault_classifier',
    model_version: 'fault_classifier-v3',
    is_anomaly: false,
    anomaly_score: 0.12,
    ...overrides,
  };
}

function sample(overrides = {}) {
  return {
    schema_version: 'normalized_sample_v1',
    source: 'measured_normal',
    device_id: 'device001',
    pack_id: 'PACK-01',
    run_id: 'run-001',
    scenario_id: 'normal',
    timestamp_utc: '2026-11-18T06:00:00Z',
    t_sim_s: 12.5,
    cell_voltage_v: [0.71, 0.72, 0.7, null],
    cumulative_tap_voltage_v: [0.71, 1.43, 2.13, null],
    cell_temperature_c: [25.1, 25.3, 25.0, 24.9],
    temperature_quality: ['VALID', 'VALID', 'VALID', 'VALID'],
    pack_current_a: -0.05,
    current_quality: 'VALID',
    charge_commanded: false,
    discharge_commanded: true,
    pack_relay_commanded: true,
    esr_command_mask: 0,
    leak_command_mask: 0,
    heater_pwm_command: [0, 0, 0, 0],
    trip_reason: 'NONE',
    controller_state: 'RUN',
    voltage_quality: 'VALID',
    fault_requested: null,
    fault_modeled_applied: null,
    physical_fault_verified: false,
    physical_harness_verified: false,
    calibration_id: null,
    firmware_version: 'nano-1.4.0',
    hardware_revision: 'rev-b',
    raw_log_ref: 'raw/run-001/uart.jsonl',
    ...overrides,
  };
}

const errorsOf = (validate) => JSON.stringify(validate.errors);

test('기본 ai_prediction 은 통과', () => {
  assert.equal(validatePrediction(prediction()), true, errorsOf(validatePrediction));
});

test('계약 B 추가 필드(pack_id, cell_id, stage, probability, ...)와 ANOMALY 허용', () => {
  const p = prediction({
    pack_id: 'PACK-01',
    cell_id: 3,
    stage: 'fault',
    probability: 0.87,
    scores: { heat: 0.87, leak: 0.1 },
    match: 'heat',
    protection_requested: true,
    event: 'FAULT_DETECTED',
    is_anomaly: true,
    anomaly_score: 3.2, // residual 점수는 1 을 넘을 수 있다
    predicted_fault_type: 'ANOMALY',
  });
  assert.equal(validatePrediction(p), true, errorsOf(validatePrediction));
});

test('cell_id 범위 밖·모르는 고장 종류·model_name 누락은 거부', () => {
  assert.equal(validatePrediction(prediction({ cell_id: 5 })), false);
  assert.equal(validatePrediction(prediction({ predicted_fault_type: 'EXPLODED' })), false);
  const { model_name, ...withoutName } = prediction();
  assert.equal(validatePrediction(withoutName), false, model_name);
});

test('normalized_sample: 기본 샘플 통과', () => {
  assert.equal(validateSample(sample()), true, errorsOf(validateSample));
});

test('normalized_sample: model_ver·record_status (계약 C)', () => {
  assert.equal(validateSample(sample({
    model_ver: { fault_classifier: 'fault_classifier-v3', residual: 'residual-v1' },
    record_status: 'MISSING_TELEMETRY',
  })), true, errorsOf(validateSample));
  assert.equal(validateSample(sample({ model_ver: null, record_status: 'OK' })), true, errorsOf(validateSample));

  assert.equal(validateSample(sample({ model_ver: { residual: 3 } })), false);
  assert.equal(validateSample(sample({ record_status: 'BROKEN' })), false);
});
