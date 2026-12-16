import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// The URL is optional here so `prisma generate` works at build time without a database.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
    // Only for "prisma migrate dev", when the database user may not create databases.
    ...(process.env.SHADOW_DATABASE_URL ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } : {}),
  },
});
