# CellGuard MQTT JSON Schemas v1

| Topic | JSON Schema | 근거 |
|---|---|---|
| `cellguard/v1/{device_id}/telemetry` | `normalized_sample_v1.schema.json` | 제공된 원본 JSON Schema **그대로 재구성** |
| `cellguard/v1/{device_id}/events` | `fault_event_v1.schema.json` | `cellguard_schema.sql`의 `fault_events` 제약조건 기반 **신규 제안** |
| `cellguard/v1/{device_id}/selftest` | `selftest_report_v1.schema.json` | `health_reports` 제약조건 기반 **신규 제안** |
| `cellguard/v1/{device_id}/diagnostics` | `diagnostic_record_v1.schema.json` | `diagnostic_records` 컬럼 기반 **신규 제안** |

## 검증 원칙
- MQTT 메시지는 Topic별 해당 스키마로 검증한다. `device_id`는 Topic의 ID와 JSON의 ID가 일치하는지 Gateway가 **추가 검사**한다.
- `format: date-time` 검증은 Ajv에서 `ajv-formats`를 추가해야 적용된다.
- Telemetry의 기본 필수 28개 및 source별 조건부 필수 규칙은 원본을 유지한다.
- `additionalProperties: true`: 원본 보존과 확장성을 위해 미정의 필드도 허용한다.
- Telemetry `record_status`는 원본 JSON Schema에 없으며, PostgreSQL에서는 `payload.record_status`와 DB 컬럼 값이 같아야 한다. Gateway에서 생성하는 방식을 **제안**하지만, 수신 원본 불변 저장 원칙과 충돌할 수 있으므로 확정 필요.
- Events `event_id`는 PostgreSQL에서 필수. 이 초안은 MQTT 발행 측이 전송하도록 정함. 만약 Gateway에서 생성하기로 한다면 해당 필드를 스키마 `required`에서 제외하고 저장 전에 생성해야 한다.
- Selftest `report_hash`, Diagnostics `diagnostic_hash`, 각 `received_at`은 MQTT 필수가 아닌 DB/Gateway 생성 항목이다.
- Diagnostics `schema_version=diagnostic_record_v1`은 **이번에 새로 제안한 버전명**이다. 기존 DB는 버전을 강제하지 않는다.
- Selftest `finished_at`은 없거나 null 가능하며, 문자열일 경우 ISO date-time 형식으로 검증한다.
- InfluxDB의 `transport.*`, `telemetry_seq`, `record_status` 등은 Telemetry 원본의 `required` 항목이 아니며, 일부는 `additionalProperties`로 허용된다. Influx 변환은 별도 명세를 따른다.
- 이 파일들은 MQTT **payload**만 검증한다. QoS, retain, 1Hz 간격, Topic 이름, 중복 수신 처리는 Gateway 로직/운영 명세에서 다룬다.

## 사용 예
```bash
npm install ajv ajv-formats
```
```js
const Ajv = require('ajv');
const addFormats = require('ajv-formats');
const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
const schema = require('./schemas/normalized_sample_v1.schema.json');
const validate = ajv.compile(schema);
console.log(validate(message), validate.errors);
```

## 팀 확정 전에 확인할 사항
1. Events `event_id`를 Raspberry Pi/수집기에서 생성할지 Gateway에서 생성할지.
2. Selftest `run_id` 및 `finished_at` 생략/NULL 정책, 세부 `checks` 구조.
3. Diagnostics 버전명 및 세부 `kind`/`details` 구조.
4. `record_status`와 원본 JSON 보존 정책의 충돌 해결.


# CellGuard MQTT Gateway update

Copy `schemaValidator.js`, `mockHardware.js`, `mqttClient.js` and the `schemas/` directory into your existing API Gateway project (same directory as `server.js`).

```bash
npm install ajv ajv-formats
node server.js
# In another terminal:
node mockHardware.js
```

The code uses CommonJS (`require`) and JSON Schema Draft 2020-12 (`Ajv2020`).

- `schemaValidator.js`: validates each of four topic payloads against its schema.
- `mockHardware.js`: publishes synthetic telemetry at 1Hz, plus example BOOT event, selftest, and diagnostics on connection.
- `mqttClient.js`: subscribes to four `cellguard/v1/+/<kind>` topics, parses, checks topic `device_id` against payload, and validates.
- DB persistence and WebSocket forwarding are TODOs.
- `record_status` is deliberately not generated yet; resolve DB original-payload policy when implementing persistence.
- The telemetry schema is unchanged from the provided hardware contract; other three schemas are previously drafted Gateway-side contracts that still require hardware-team agreement.
