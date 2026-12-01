#!/usr/bin/env node
// 관리자 계정 만들기 / 비밀번호 바꾸기 (계약 F)
//
//   node scripts/create-admin.js <username> [--role admin|viewer]
//
// 비밀번호는 명령줄 인자로 받지 않는다 (셸 기록·ps 에 남지 않게).
//   - 환경변수 ADMIN_PASSWORD 가 있으면 그것을 쓴다.
//   - 터미널이면 두 번 입력받는다 (화면에 표시하지 않음).
//   - 파이프면 표준입력 첫 줄을 쓴다.
// 같은 이름이 있으면 비밀번호와 역할을 바꾼다. 실행 전에 스키마 마이그레이션을 먼저 적용한다.
// DB 접속 정보는 게이트웨이와 같은 환경변수(POSTGRES_*)를 쓴다.
const path = require('node:path');
const readline = require('node:readline');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const MIN_PASSWORD_LENGTH = 10;
const USERNAME = /^[A-Za-z0-9_.@-]{1,64}$/;

function usage(message) {
  if (message) console.error(`오류: ${message}`);
  console.error('사용법: node scripts/create-admin.js <username> [--role admin|viewer]');
  console.error('비밀번호: 환경변수 ADMIN_PASSWORD 또는 표준입력');
  process.exit(2);
}

function parseArgs(argv) {
  let username = null;
  let role = 'admin';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--role') {
      role = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--role=')) {
      role = arg.slice('--role='.length);
    } else if (arg === '-h' || arg === '--help') {
      usage();
    } else if (!username) {
      username = arg;
    } else {
      usage(`알 수 없는 인자: ${arg}`);
    }
  }
  if (!username || !USERNAME.test(username)) usage('username 은 영문·숫자·_.@- 1~64자여야 합니다.');
  if (!['admin', 'viewer'].includes(role)) usage('--role 은 admin 또는 viewer 입니다.');
  return { username, role };
}

// 터미널에서 입력을 화면에 표시하지 않고 한 줄 읽는다
function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = false;
    rl._writeToOutput = function writeToOutput(text) {
      if (!rl.stdoutMuted) rl.output.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });
}

function readFirstLine() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    let resolved = false;
    rl.on('line', (line) => {
      if (!resolved) {
        resolved = true;
        resolve(line);
        rl.close();
      }
    });
    rl.on('close', () => {
      if (!resolved) resolve('');
    });
  });
}

async function readPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (process.stdin.isTTY) {
    const first = await promptHidden('비밀번호: ');
    const second = await promptHidden('비밀번호 확인: ');
    if (first !== second) usage('두 비밀번호가 다릅니다.');
    return first;
  }
  return (await readFirstLine()).replace(/\r$/, '');
}

async function main() {
  const { username, role } = parseArgs(process.argv.slice(2));
  const password = await readPassword();
  if (password.length < MIN_PASSWORD_LENGTH) usage(`비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`);
  if (password.length > 256) usage('비밀번호가 너무 깁니다 (256자 이하).');

  // DB 모듈은 인자 확인이 끝난 뒤에 불러온다
  const db = require('../src/db/postgres');
  const { runMigrations } = require('../src/db/migrations');
  const { hashPassword } = require('../src/auth/password');
  const { upsertAdmin } = require('../src/db/adminUserRepository');

  try {
    await runMigrations(db);
    const { created } = await upsertAdmin(username, await hashPassword(password), role);
    console.log(created
      ? `관리자 계정을 만들었습니다: ${username} (${role})`
      : `관리자 계정을 갱신했습니다: ${username} (${role})`);
  } finally {
    await db.end?.();
  }
}

main().catch((error) => {
  console.error(`실패: ${error.message}`);
  process.exit(1);
});
