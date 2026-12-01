#!/usr/bin/env node
/**
 * Environment safety check — classifies the active environment file and warns
 * when a non-production environment is pointed at production resources.
 *
 * Usage:
 *   node scripts/check-env.mjs                  # check .env.local (warn only)
 *   node scripts/check-env.mjs --file .env.mine # check a specific file
 *   STRICT_ENV_CHECK=1 node scripts/check-env.mjs   # exit 1 on any finding
 *
 * Findings (exit 1 in strict mode):
 *   - DATABASE_URL / DIRECT_URL that look production-like (Supabase host or
 *     "prod" in the host) used outside production.
 *   - Real-looking R2 credentials without an explicit staging bucket name.
 *   - PADDLE_ENVIRONMENT=live outside production or a live client token
 *     (live_...) anywhere.
 *   - NEXTAUTH_URL / NEXT_PUBLIC_APP_URL pinned to a production domain in a
 *     local environment (reset emails and worker callbacks would leave the
 *     machine and land on production).
 *
 * An explicit acknowledgement is supported for legitimate cases (e.g. a
 * dedicated staging Supabase project): add the categories to
 * ENV_CHECK_ACK as a comma-separated list (db,r2,paddle,urls).
 *
 * This script NEVER reads or prints secret values — only hosts and shapes.
 */
import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const fileIdx = args.indexOf('--file');
const envFile = fileIdx !== -1 ? args[fileIdx + 1] : '.env.local';
const strict = process.env.STRICT_ENV_CHECK === '1';
const acked = new Set(
  (process.env.ENV_CHECK_ACK || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
);

function parseEnvFile(path) {
  if (!existsSync(path)) return {};
  const vars = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    vars[match[1]] = value.trim();
  }
  return vars;
}

const fileVars = parseEnvFile(envFile);
// Process environment wins over the file, matching dotenv/Next behaviour.
const get = (name) => (process.env[name]?.trim() || fileVars[name] || '').trim();

const findings = [];
// Running under `next dev` sets NODE_ENV=development; a bare script run has
// NODE_ENV unset. Only a Vercel production deployment counts as production.
const nonProduction = !process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'preview' || process.env.NODE_ENV !== 'production';

function hostOf(urlString) {
  try {
    return new URL(urlString).host;
  } catch {
    return null;
  }
}

// --- Database ---------------------------------------------------------------
for (const name of ['DATABASE_URL', 'DIRECT_URL']) {
  const value = get(name);
  if (!value) {
    if (name === 'DATABASE_URL') {
      findings.push({ category: 'db', level: 'error', message: `${name} is not set — the app cannot start.` });
    }
    continue;
  }
  const host = hostOf(value);
  const looksProduction = host && (/prod/i.test(host) || /supabase\.(com|co)/i.test(host));
  if (looksProduction && nonProduction && !acked.has('db')) {
    findings.push({
      category: 'db',
      level: 'warn',
      message: `${name} points at a production-like host (${host}). Local dev will read and write that data.`,
    });
  }
}

// --- R2 ----------------------------------------------------------------------
const r2KeyId = get('R2_ACCESS_KEY_ID');
const r2Bucket = get('R2_BUCKET_NAME');
if (r2KeyId && nonProduction && !acked.has('r2')) {
  findings.push({
    category: 'r2',
    level: 'warn',
    message: `R2 credentials are configured locally; exports/recordings will upload to bucket "${r2Bucket || '(unset)'}". Use a staging bucket for non-production work.`,
  });
}

// --- Paddle ------------------------------------------------------------------
const paddleEnv = get('PADDLE_ENVIRONMENT').toLowerCase();
if (paddleEnv === 'live' && nonProduction && !acked.has('paddle')) {
  findings.push({
    category: 'paddle',
    level: 'warn',
    message: 'PADDLE_ENVIRONMENT=live outside production. Preview deployments are hard-blocked in code, but local runs would use the live Paddle API.',
  });
}
if (/^live_/.test(get('PADDLE_CLIENT_TOKEN')) && nonProduction && !acked.has('paddle')) {
  findings.push({ category: 'paddle', level: 'warn', message: 'PADDLE_CLIENT_TOKEN uses a live_ token in a non-production environment.' });
}

// --- App URLs ----------------------------------------------------------------
const PROD_DOMAINS = /(^|\.)supersmartx\.com$/i;
for (const name of ['NEXTAUTH_URL', 'NEXT_PUBLIC_APP_URL']) {
  const host = hostOf(get(name));
  if (host && PROD_DOMAINS.test(host) && nonProduction && !acked.has('urls')) {
    findings.push({
      category: 'urls',
      level: 'warn',
      message: `${name} is pinned to production domain ${host}. Password-reset emails and billing worker callbacks generated locally will target production.`,
    });
  }
}

// --- Report ------------------------------------------------------------------
if (findings.length === 0) {
  console.log(`[env:check] ${envFile}: no production-resource findings.`);
  process.exit(0);
}

console.log(`[env:check] ${envFile}:`);
for (const f of findings) {
  const tag = acked.has(f.category) ? 'ACKNOWLEDGED' : f.level.toUpperCase();
  console.log(`  [${tag}] ${f.message}`);
}
console.log(
  findings.some((f) => f.level === 'error')
    ? '[env:check] Fix the errors above before starting the app.'
    : '[env:check] Recommended: point local dev at a disposable Postgres (see docs/environments.md).'
    + ' Acknowledge deliberately with ENV_CHECK_ACK=db,r2,paddle,urls.',
);
process.exit(strict && findings.some((f) => f.level !== 'info' && !acked.has(f.category)) ? 1 : 0);
