import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { Tooltip } from '@/components/ui/Tooltip';

/**
 * The portaled tooltip bubble exists only after mount. Rendering it during
 * SSR/first client render caused a hydration mismatch on every page using
 * the rail (server HTML lacks the portal content the client tree adds).
 */
describe('Tooltip hydration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates without mismatch and still shows the bubble on hover', async () => {
    const tree = (
      <Tooltip content="Create" side="right">
        <button type="button">Create</button>
      </Tooltip>
    );
    const html = renderToString(tree);
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, tree);
    });
    const hydrationErrors = errorSpy.mock.calls
      .map((call) => call.map(String).join(' '))
      .filter((message) => /hydrat|did not match|server.*client/i.test(message));
    expect(hydrationErrors).toEqual([]);

    const wrapper = screen.getByRole('button', { name: 'Create' }).closest('div');
    expect(wrapper).not.toBeNull();
    fireEvent.mouseEnter(wrapper as HTMLElement);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Create');
    await act(async () => { root.unmount(); });
  });

  it('renders no bubble inline (nothing for ancestor overflow to capture)', () => {
    const { unmount } = render(
      <div style={{ overflowY: 'auto' }}>
        <Tooltip content="Hidden bubble" side="right">
          <button type="button">Hover</button>
        </Tooltip>
      </div>,
    );
    // The bubble lives in a body portal at opacity 0 — never inside the
    // overflow container that used to grow a phantom horizontal scrollbar.
    const bubble = screen.getByRole('tooltip');
    expect(bubble.parentElement).toBe(document.body);
    unmount();
  });
});
