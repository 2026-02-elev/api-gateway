# CellGuard InfluxDB 스키마 v1

텔레메트리(`cellguard/v1/{device_id}/telemetry`, normalized_sample_v1)를 **대시보드/시계열 조회용**으로 InfluxDB 2.x에 넣는 규칙.
원본 전체는 PostgreSQL `telemetry_samples.payload`에 따로 저장되므로, 여기엔 아래 표에 있는 필드만 넣는다. 표에 없는 키는 무시.

## 기본 구조

| 항목 | 값 |
| --- | --- |
| measurement | `cellguard_telemetry` |
| timestamp | JSON `timestamp_utc` → UTC epoch **나노초** (서버 수신 시각 쓰면 안 됨) |
| tags | `device_id`, `pack_id`, `run_id` |

- `run_id`를 tag로 둔 이유: 같은 시각에 다른 run 데이터가 와도 한 포인트로 합쳐지지 않게 하려고. 대신 run이 많아지면 series 수가 늘어나니 지켜볼 것.

## 필수 규칙

1. **값이 null이면 필드를 아예 빼고 쓴다. 절대 0으로 채우지 않는다.** (0이면 진짜 측정값처럼 보임)
2. 데이터가 빠진 1초 슬롯도 포인트는 쓴다 → `record_status="MISSING_TELEMETRY"` + 품질 필드(`current_quality`, `voltage_quality`)만 넣고, 전압·전류·온도 필드는 생략.
3. 필드 타입은 항상 고정. 한 번 float로 쓴 필드를 나중에 integer로 쓰면 Influx가 거부함.
   - `trip_reason`은 원본에서 문자열/정수 둘 다 올 수 있어서 **무조건 문자열로 변환**해서 쓴다.
4. Influx 쓰기가 성공하면 PostgreSQL `telemetry_samples.influx_synced_at`을 업데이트. NULL인 행은 재시도 대상.

## 필드 — 단일 값

(†: 원본 스키마 필수 필드가 아님. payload에 있을 때만 씀)

| JSON 경로 | Influx 필드 | 타입 | 설명 |
| --- | --- | --- | --- |
| `record_status` | `record_status` | string | `OK` / `MISSING_TELEMETRY` |
| `source` | `source` | string | `synthetic`(합성) / `measured_normal`(실측 정상) / `measured_fault_injection`(실측 고장주입) |
| `scenario_id` | `scenario_id` | string | 시나리오 ID |
| `t_sim_s` | `t_sim_s` | float | run 기준 경과 시간(초) |
| `pack_current_a` | `pack_current_a` | float | 팩 전류(A) |
| `current_quality` | `current_quality` | string | 전류값 품질: `VALID` / `INA219_UNAVAILABLE` / `I2C_ERROR` / `MISSING` / `OUT_OF_RANGE` |
| `current_age_s` † | `current_age_s` | float | 전류 측정값이 얼마나 오래된 값인지(초) |
| `charge_commanded` | `charge_commanded` | boolean | 충전 명령 상태 |
| `discharge_commanded` | `discharge_commanded` | boolean | 방전 명령 상태 |
| `pack_relay_commanded` | `pack_relay_commanded` | boolean | 팩 릴레이 명령 상태 |
| `pack_relay_commanded_known` † | `pack_relay_commanded_known` | boolean | 위 릴레이 상태값을 신뢰할 수 있는지 |
| `esr_command_mask` | `esr_command_mask` | integer | ESR 고장 주입 대상 셀 비트마스크 (0~15) |
| `leak_command_mask` | `leak_command_mask` | integer | 누설 고장 주입 대상 셀 비트마스크 (0~15) |
| `trip_reason` | `trip_reason` | string | 보호 동작(트립) 사유 — **문자열로 변환** |
| `trip_code` † | `trip_code` | integer | 트립 코드 |
| `controller_state` | `controller_state` | string | 컨트롤러 상태 |
| `command_state_source` † | `command_state_source` | string | 명령 상태값의 출처 |
| `voltage_quality` | `voltage_quality` | string | 전압값 품질: `VALID` / `ADC_SATURATED` / `TAP_INVERSION` / `AREF_INVALID` / `MISSING` / `OTHER_ERROR` |
| `voltage_quality_bits` † | `voltage_quality_bits` | integer | 전압 품질 비트 |
| `temperature_quality_mask` † | `temperature_quality_mask` | integer | 온도 품질 비트마스크 |
| `nano_boot_epoch` † | `nano_boot_epoch` | integer | Nano 부팅 회차 |
| `nano_millis` † | `nano_millis` | integer | Nano 내부 millis 값 |
| `telemetry_seq` † | `telemetry_seq` | integer | 텔레메트리 시퀀스 번호 |
| `transport.crc_errors_since_last` † | `uart_crc_errors` | integer | 직전 샘플 이후 UART CRC 오류 수 |
| `transport.duplicates_since_last` † | `uart_duplicates` | integer | 직전 샘플 이후 UART 중복 수신 수 |
| `transport.format_errors_since_last` † | `uart_format_errors` | integer | 직전 샘플 이후 UART 형식 오류 수 |

## 필드 — 셀별 배열 (길이 4 → 필드 4개로 펼침)

배열 인덱스 0~3 → 셀 번호 1~4. 예: `cell_voltage_v[0]` → `cell1_voltage_v`. 원소가 null이면 그 필드만 생략.

| JSON 경로 | Influx 필드 | 타입 | 설명 |
| --- | --- | --- | --- |
| `cell_voltage_v` | `cell1_voltage_v` ~ `cell4_voltage_v` | float | 셀 전압(V) |
| `cumulative_tap_voltage_v` | `tap1_voltage_v` ~ `tap4_voltage_v` | float | 탭 누적 전압(V) |
| `cell_temperature_c` | `cell1_temperature_c` ~ `cell4_temperature_c` | float | 셀 온도(°C) |
| `temperature_quality` | `cell1_temperature_quality` ~ `cell4_temperature_quality` | string | 온도값 품질: `VALID` / `SATURATED_OR_OPEN` / `SHORT_OR_LOW` / `ADC_INVALID` / `MISSING` |
| `nano_adc_tap_raw` | `cell1_adc_tap_raw` ~ `cell4_adc_tap_raw` | integer | 탭 전압 ADC 원시값 (0~1023) |
| `nano_adc_ntc_raw` | `cell1_adc_ntc_raw` ~ `cell4_adc_ntc_raw` | integer | NTC(온도) ADC 원시값 (0~1023) |
| `heater_pwm_command` | `cell1_heater_pwm` ~ `cell4_heater_pwm` | integer | 히터 PWM 명령 (0~255) |

## 예시 (line protocol, 일부 필드만)

```
cellguard_telemetry,device_id=cellguard-001,pack_id=pack-01,run_id=run-001 record_status="OK",source="measured_normal",cell1_voltage_v=0.75,cell2_voltage_v=0.74,pack_current_a=0.01,charge_commanded=false,telemetry_seq=1i 1793160000000000000
```

- 정수는 끝에 `i`, 문자열은 큰따옴표.
- 끝의 숫자가 timestamp(ns). 실제로는 payload의 `timestamp_utc`를 변환한 값을 쓴다.
