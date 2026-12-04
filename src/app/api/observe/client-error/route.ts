import { NextRequest, NextResponse } from 'next/server';
import { logger, getRequestId } from '@/lib/observe/logger';
import { readBoundedBody } from '@/lib/request-body';
import { rateLimitDistributed } from '@/lib/rate-limit';

const ALLOWED_KINDS = new Set(['recording_failed', 'video_playback_failed', 'export_encoder_failed', 'export_failed']);
const MAX_BODY_BYTES = 8 * 1024;

export async function POST(request: NextRequest) {
  try {
    // Match the login and password-reset routes: the trusted ingress appends
    // the connecting peer to the end of X-Forwarded-For.
    const ip = request.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown';
    const rl = await rateLimitDistributed(`client-error:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } });
    }
    const requestId = getRequestId(request);
    const raw = await readBoundedBody(request, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { kind, plan, duration, platform, browser } = body as {
      kind?: unknown;
      plan?: unknown;
      duration?: unknown;
      platform?: unknown;
      browser?: unknown;
    };

    if (typeof kind !== 'string' || !ALLOWED_KINDS.has(kind)) {
      return NextResponse.json({ error: 'Invalid kind' }, { status: 400 });
    }

    // Never log video blob, script, URL
    logger.warn('client_error', {
      route: '/api/observe/client-error',
      requestId,
      kind,
      plan: typeof plan === 'string' ? plan.slice(0, 20) : undefined,
      duration: typeof duration === 'number' ? Math.round(duration) : undefined,
      platform: typeof platform === 'string' ? platform.slice(0, 20) : undefined,
      browser: typeof browser === 'string' ? browser.slice(0, 30) : undefined,
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
