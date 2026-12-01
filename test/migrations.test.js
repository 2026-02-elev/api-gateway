// 기동 마이그레이션(src/db/migrations.js) 정적 검사: 몇 번을 돌려도 안전한 문만 있는지
//
// TEST_PG=postgres://... 가 있으면 실제 DB 에 두 번 연달아 돌려 본다 (빈 DB 또는 init SQL 적용된 DB).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { STATEMENTS, runMigrations } = require('../src/db/migrations');

const normalize = (sql) => sql.replace(/\s+/g, ' ').trim();
const all = STATEMENTS.map(normalize);

test('CREATE TABLE / INDEX 는 모두 IF NOT EXISTS', () => {
  for (const sql of all) {
    for (const match of sql.matchAll(/CREATE (UNIQUE )?(TABLE|INDEX)( \S+){0,3}/gi)) {
      assert.match(match[0], /IF NOT EXISTS/i, sql.slice(0, 120));
    }
  }
});

test('ADD COLUMN 은 IF NOT EXISTS, DROP CONSTRAINT 는 IF EXISTS', () => {
  for (const sql of all) {
    for (const match of sql.matchAll(/ADD COLUMN( \S+){3}/gi)) {
      assert.match(match[0], /ADD COLUMN IF NOT EXISTS/i, sql);
    }
    for (const match of sql.matchAll(/DROP CONSTRAINT( \S+){3}/gi)) {
      assert.match(match[0], /DROP CONSTRAINT IF EXISTS/i, sql);
    }
  }
});

test('파괴적인 문이 없다 (DROP TABLE/COLUMN, TRUNCATE, DELETE)', () => {
  for (const sql of all) {
    assert.doesNotMatch(sql, /DROP (TABLE|COLUMN|SCHEMA|INDEX)/i, sql.slice(0, 120));
    assert.doesNotMatch(sql, /\bTRUNCATE\b|\bDELETE FROM\b/i, sql.slice(0, 120));
  }
});

test('telemetry_samples(대용량)는 변경하지 않는다', () => {
  for (const sql of all) {
    assert.doesNotMatch(sql, /(ALTER TABLE|UPDATE|INSERT INTO|CREATE INDEX[^;]* ON) (cellguard\.)?telemetry_samples/i, sql.slice(0, 120));
  }
});

test('이름 변경은 옛 것이 있고 새 것이 없을 때만', () => {
  for (const sql of all.filter((s) => /RENAME TO/i.test(s))) {
    assert.match(sql, /^DO \$\$/, '이름 변경은 DO 블록 안에서');
    assert.match(sql, /to_regclass\(/i);
    assert.match(sql, /IS NULL/i);
  }
});

test('init SQL 과 마이그레이션이 같은 새 테이블을 만든다', () => {
  const initSql = fs.readFileSync(
    path.join(__dirname, '..', 'docker', 'postgres', 'init', 'cellguard_schema.sql'),
    'utf8',
  );
  for (const table of ['ai_predictions', 'pack_calibrations', 'pack_calibration_history', 'admin_users', 'influx_sync_failures']) {
    assert.match(initSql, new RegExp(`CREATE TABLE IF NOT EXISTS cellguard\\.${table}\\b`), `init SQL: ${table}`);
    assert.ok(all.some((s) => s.includes(`CREATE TABLE IF NOT EXISTS cellguard.${table} (`)), `migration: ${table}`);
  }
  assert.doesNotMatch(initSql, /CREATE TABLE[^(]*edge_ai_results/);
});

test('실제 PostgreSQL 에 두 번 적용 (TEST_PG 있을 때만)', { skip: !process.env.TEST_PG }, async () => {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.TEST_PG });
  const quiet = { log() {}, error() {} };
  try {
    await runMigrations(pool, { log: quiet });
    await runMigrations(pool, { log: quiet });
    const { rows } = await pool.query(`
      SELECT to_regclass('cellguard.ai_predictions') AS ai,
             to_regclass('cellguard.edge_ai_results') AS old,
             to_regclass('cellguard.admin_users') AS admins`);
    assert.ok(rows[0].ai);
    assert.equal(rows[0].old, null);
    assert.ok(rows[0].admins);
  } finally {
    await pool.end();
  }
});
