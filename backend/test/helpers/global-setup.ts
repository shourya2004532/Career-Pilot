import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

export const testDatabaseUrl = (): string => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Set TEST_DATABASE_URL to an empty PostgreSQL database for the integration tests.');
  // These tests delete everything, so the name must say that the database is for tests.
  if (!/test/i.test(new URL(url).pathname)) throw new Error('TEST_DATABASE_URL must point to a database with "test" in its name.');
  return url;
};

/** Rebuilds the database from the real migration files, so the tests also prove that the migrations work. */
export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const dir = path.resolve('prisma/migrations');
    for (const name of (await fs.readdir(dir)).sort()) {
      const file = path.join(dir, name, 'migration.sql');
      const sql = await fs.readFile(file, 'utf8').catch(() => null);
      if (sql) await client.query(sql);
    }
  } finally {
    await client.end();
  }
}
