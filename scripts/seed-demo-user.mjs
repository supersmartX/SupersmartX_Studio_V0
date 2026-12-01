/**
 * Local demo-account seed — creates a deterministic login for local testing.
 *
 *   node scripts/seed-demo-user.mjs
 *
 * Credentials created:  demo@studio.local / DemoPass1!
 *
 * Safety guards:
 *  - Refuses to run with NODE_ENV=production.
 *  - Requires the explicit opt-in DEMO_SEED=1 (it writes to whatever database
 *    DATABASE_URL points at).
 *  - Warns loudly and refuses when DATABASE_URL does not point at localhost,
 *    unless DEMO_SEED_ALLOW_REMOTE=1 is also set — the Supabase/production
 *    database must never receive the demo account by accident.
 *
 * Idempotent: re-running updates nothing if the account already exists.
 * Uses the exact same write shape as src/lib/db/index.ts createUser
 * (bcrypt hash, plan 'free', sessionVersion 0) so NextAuth credentials login
 * accepts it unchanged.
 */
import bcrypt from 'bcryptjs';

const DEMO_EMAIL = 'demo@studio.local';
const DEMO_PASSWORD = 'DemoPass1!';
const DEMO_NAME = 'Demo User';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed the demo user: NODE_ENV is production.');
  process.exit(1);
}
if (process.env.DEMO_SEED !== '1') {
  console.error('This script writes a user row to DATABASE_URL. Re-run with DEMO_SEED=1 to confirm.');
  process.exit(1);
}
const dbUrl = process.env.DATABASE_URL || '';
const isLocal = /localhost|127\.0\.0\.1|::1/.test(dbUrl);
if (!dbUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
if (!isLocal && process.env.DEMO_SEED_ALLOW_REMOTE !== '1') {
  console.error(`Refusing: DATABASE_URL does not point at localhost (${dbUrl.replace(/:[^:@/]+@/, ':***@')}).`);
  console.error('Point it at a local Postgres (e.g. docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres),');
  console.error('or set DEMO_SEED_ALLOW_REMOTE=1 if you are certain this database is not shared/production.');
  process.exit(1);
}

const { PrismaClient } = await import('@prisma/client');
const prisma = new PrismaClient();

try {
  const existing = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (existing) {
    console.log(`Demo user already exists: ${DEMO_EMAIL} (password: ${DEMO_PASSWORD})`);
  } else {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
    await prisma.user.create({
      data: {
        id: `user-${crypto.randomUUID()}`,
        email: DEMO_EMAIL,
        name: DEMO_NAME,
        passwordHash,
        plan: 'free',
        sessionVersion: 0,
      },
    });
    console.log(`Seeded demo user: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  }
  console.log('Sign in on the app (e.g. http://localhost:3000/auth/signin) with those credentials.');
} catch (err) {
  console.error('Seed failed:', err instanceof Error ? err.message : err);
  console.error('If the users table does not exist yet, run the app once (npx prisma migrate deploy / ensureMigration) first.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
