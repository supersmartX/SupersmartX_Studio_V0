// Read-only diagnostics: reports only structural facts about DATABASE_URL —
// never prints credentials, the full URL, or the database name.
const fs = require('fs');

const raw = fs.readFileSync('.env.local', 'utf8');
const m = raw.match(/^DATABASE_URL=(.*)$/m);
if (!m) {
  console.log('DATABASE_URL: not present in .env.local');
  process.exit(0);
}
let v = m[1].trim().replace(/^['"]|['"]$/g, '');
if (v.startsWith('postgresql://') || v.startsWith('postgres://')) {
  let host = '(unparsable)';
  let user = '';
  try {
    const u = new URL(v);
    host = u.hostname;
    user = decodeURIComponent(u.username || '');
  } catch {}
  const flags = {
    present: true,
    protocol: 'postgres',
    hostLooksLikeVercel: /vercel|neon|co\.rds|amazonaws|supabase|pg/i.test(host),
    hostFirstLabel: host.split('.')[0].replace(/[0-9]/g, '#').slice(0, 24),
    hasUser: !!user,
    userLooksLikePlaceholder: /^(postgres|user|your|placeholder)/i.test(user),
  };
  console.log(JSON.stringify(flags));
} else {
  console.log(JSON.stringify({ present: true, protocol: 'other', length: v.length }));
}
