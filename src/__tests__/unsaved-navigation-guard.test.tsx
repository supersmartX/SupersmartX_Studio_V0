import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

function Harness({ active }: { active: boolean }) {
  const guard = useUnsavedChangesGuard(active);
  return (
    <div>
      <button type="button" onClick={() => guard.request({ href: '/projects' })}>Navigate</button>
      {guard.dialog}
    </div>
  );
}

describe('useUnsavedChangesGuard', () => {
  beforeEach(() => push.mockClear());

  it('does not ask when there is nothing to lose', () => {
    render(<Harness active={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Navigate' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks exactly once and keeps the user in place on Escape', async () => {
    render(<Harness active />);
    fireEvent.click(screen.getByRole('button', { name: 'Navigate' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(push).not.toHaveBeenCalled();
  });

  it('navigates only after the creator confirms leaving', async () => {
    render(<Harness active />);
    fireEvent.click(screen.getByRole('button', { name: 'Navigate' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/projects'));
  });
});
