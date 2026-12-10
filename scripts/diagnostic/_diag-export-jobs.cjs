// READ-ONLY incident diagnostics: lists recent export jobs' status and the
// client-reported failure message. Prints no credentials and no user IDs.
const fs = require('fs');

const raw = fs.readFileSync('.env.local', 'utf8');
const m = raw.match(/^DATABASE_URL=(.*)$/m);
if (m) {
  process.env.DATABASE_URL = m[1].trim().replace(/^['"]|['"]$/g, '');
}

async function main() {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const jobs = await prisma.exportJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: {
        id: true,
        status: true,
        errorMessage: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        stagingR2Key: true,
        configJson: true,
      },
    });
    console.log('rows:', jobs.length);
    for (const j of jobs) {
      const shape = !j.stagingR2Key
        ? 'none'
        : j.stagingR2Key.startsWith('exports/')
          ? 'exports/'
          : j.stagingR2Key.startsWith('staging/')
            ? 'staging/'
            : 'other';
      console.log(JSON.stringify({
        id: j.id,
        status: j.status,
        errorMessage: j.errorMessage,
        createdAt: j.createdAt.toISOString(),
        startedAt: j.startedAt ? j.startedAt.toISOString() : null,
        completedAt: j.completedAt ? j.completedAt.toISOString() : null,
        stagingKeyShape: shape,
      }));
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.log('QUERY_FAILED:', e.message);
  process.exitCode = 1;
});
