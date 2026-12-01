import pg from "pg";

import { config } from "../config.js";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.pgPoolMax,
  ssl: config.env === "production" ? { rejectUnauthorized: true } : false
});

export const query = (text, params = []) => {
  return pool.query(text, params);
};
