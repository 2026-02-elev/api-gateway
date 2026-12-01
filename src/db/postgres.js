const { Pool } = require("pg");
require("dotenv").config({ quiet: true });

const pool = new Pool({
  host: process.env.POSTGRES_HOST || "localhost",
  port: Number(process.env.POSTGRES_PORT || 5433),
  database: process.env.POSTGRES_DB || "cellguard",
  user: process.env.POSTGRES_USER || "cellguard",
  password: process.env.POSTGRES_PASSWORD,
});

pool.on("error", (err) => {
  console.error("[PostgreSQL] 연결 오류:", err);
});

module.exports = pool;