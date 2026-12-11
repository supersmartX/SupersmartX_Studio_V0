import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * GET /api/projects/[id]/compositions has two distinct "nothing there" cases
 * and they must not look the same to the browser:
 *
 *  - project owned by the caller, no composition saved yet → 200 with
 *    `composition: null`. This is the state of EVERY fresh project. It used
 *    to answer 404, so the editor's first load logged a red failed request in
 *    the console for a flow that was working correctly.
 *  - project missing or not owned → 404 (fail closed, as before).
 */

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getProjectComposition: vi.fn(),
  upsertProjectComposition: vi.fn(),
  deleteProjectComposition: vi.fn(),
}));

vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/project-compositions', () => ({
  getProjectComposition: mocks.getProjectComposition,
  upsertProjectComposition: mocks.upsertProjectComposition,
  deleteProjectComposition: mocks.deleteProjectComposition,
}));

import { GET } from '@/app/api/projects/[id]/compositions/route';

const PROJECT_ID = 'becbfed7-0f7d-47e8-8ae1-4de29c737731';

function request() {
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/compositions`);
}

function context(id = PROJECT_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: 'user_1' } } as never);
});

describe('GET /api/projects/[id]/compositions', () => {
  it('answers 200 with composition:null when nothing has been saved yet', async () => {
    mocks.getProjectComposition.mockResolvedValue(null as never);

    const res = await GET(request(), context());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, composition: null });
    expect(mocks.getProjectComposition).toHaveBeenCalledWith('user_1', PROJECT_ID);
  });

  it('answers 404 only when the project is missing or unowned', async () => {
    const err = Object.assign(new Error('Project not found'), { status: 404 });
    mocks.getProjectComposition.mockRejectedValue(err as never);

    const res = await GET(request(), context());

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Project not found' });
  });

  it('still returns the saved composition unchanged', async () => {
    const composition = { projectId: PROJECT_ID, version: 3, timeline: { version: 1 } };
    mocks.getProjectComposition.mockResolvedValue(composition as never);

    const res = await GET(request(), context());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, composition });
  });

  it('rejects unauthenticated callers before touching the database', async () => {
    mocks.auth.mockResolvedValue(null as never);

    const res = await GET(request(), context());

    expect(res.status).toBe(401);
    expect(mocks.getProjectComposition).not.toHaveBeenCalled();
  });
});
