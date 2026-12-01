// 관리자 계정 (cellguard.admin_users)
const db = require('./postgres');

async function findByUsername(username) {
  const { rows } = await db.query(
    `SELECT id, username, password_hash, role, created_at, last_login_at
       FROM cellguard.admin_users
      WHERE username = $1`,
    [username],
  );
  return rows[0] ?? null;
}

async function recordLogin(id) {
  await db.query('UPDATE cellguard.admin_users SET last_login_at = now() WHERE id = $1', [id]);
}

// 있으면 비밀번호·역할을 바꾸고, 없으면 만든다. 반환: { created: boolean }
async function upsertAdmin(username, passwordHash, role, client = db) {
  const { rows } = await client.query(
    `INSERT INTO cellguard.admin_users (username, password_hash, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (username) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           role = EXCLUDED.role
     RETURNING (xmax = 0) AS created`,
    [username, passwordHash, role],
  );
  return { created: rows[0].created };
}

module.exports = { findByUsername, recordLogin, upsertAdmin };
