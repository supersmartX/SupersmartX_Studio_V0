import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NewRemixProject } from '@/features/edit/components/NewRemixProject';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  saveLocalProject: vi.fn(),
  newDeviceProjectId: vi.fn(() => 'local-new-1'),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('@/lib/local-projects-store', () => ({ saveLocalProject: mocks.saveLocalProject }));
vi.mock('@/lib/device-project-import', () => ({ newDeviceProjectId: mocks.newDeviceProjectId }));
vi.mock('@/lib/project-compositions', () => ({ createDefaultTimeline: vi.fn(() => ({ tracks: [] })) }));

/**
 * `/studio/editor/new` for guests: mint a real device project row, then
 * replace the URL with its concrete id so the editor never opens id-less.
 */
describe('NewRemixProject (guest /studio/editor/new)', () => {
  beforeEach(() => {
    mocks.replace.mockReset();
    mocks.saveLocalProject.mockReset().mockResolvedValue(undefined);
    mocks.newDeviceProjectId.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('creates the device project once and replaces the URL with its id', async () => {
    const { unmount } = render(<NewRemixProject />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/studio/editor/local-new-1'));
    expect(mocks.saveLocalProject).toHaveBeenCalledTimes(1);
    expect(mocks.saveLocalProject).toHaveBeenCalledWith(expect.objectContaining({
      id: 'local-new-1',
      name: 'Untitled project',
      media: [],
    }));
    unmount();
  });
});
