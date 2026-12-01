import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const { Client } = pg;

const migrationDir = path.resolve(process.cwd(), "../database/migrations");
const action = process.argv[2];

const actionMap = {
  migrate: [
    "001_initial_safety_guardian_schema.sql",
    "004_auth_credentials.sql"
  ],
  seed: [
    "002_seed_test_data.sql",
    "005_seed_auth_credentials.sql"
  ],
  reset: ["003_seed_reset.sql"],
  all: [
    "001_initial_safety_guardian_schema.sql",
    "004_auth_credentials.sql",
    "002_seed_test_data.sql",
    "005_seed_auth_credentials.sql"
  ]
};

if (!action || !Object.hasOwn(actionMap, action)) {
  console.error("Usage: node scripts/run-migrations.mjs [migrate|seed|reset|all]");
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required to run migrations.");
  process.exit(1);
}

const client = new Client({ connectionString: databaseUrl });

const run = async () => {
  await client.connect();

  for (const file of actionMap[action]) {
    const absolutePath = path.join(migrationDir, file);
    const sql = await fs.readFile(absolutePath, "utf8");
    console.log(`Applying ${file}`);
    await client.query(sql);
  }

  await client.end();
  console.log(`Migration action '${action}' completed.`);
};

run().catch(async (error) => {
  console.error("Migration failed", error);
  await client.end();
  process.exit(1);
});
