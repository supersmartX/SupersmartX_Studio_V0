import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrandTab } from '@/features/edit/components/BrandTab';
import * as brandAssets from '@/lib/brand-assets';

/**
 * Brand text presets: applying must hand the EDITED text to the editor, and an
 * edit must persist (save back to the local kit) instead of being lost.
 */
describe('BrandTab text presets', () => {
  beforeEach(() => {
    vi.spyOn(brandAssets, 'listBrandAssets').mockResolvedValue([
      {
        id: 'custom-1',
        kind: 'text',
        name: 'Outro',
        text: 'Thanks for watching',
        createdAt: '2025-01-02T00:00:00.000Z',
        style: { fontSize: 44, color: '#FFFFFF', align: 'center' },
      },
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies the preset text to the editor', async () => {
    const onApplyText = vi.fn();
    render(<BrandTab onApplyColor={vi.fn()} onApplyText={onApplyText} onApplyMedia={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Outro' }));

    expect(onApplyText).toHaveBeenCalledWith(expect.objectContaining({
      id: 'custom-1',
      text: 'Thanks for watching',
    }));
  });

  it('saves an edit back to the brand kit so it persists', async () => {
    const save = vi.spyOn(brandAssets, 'saveBrandAsset').mockResolvedValue(undefined);
    render(<BrandTab onApplyColor={vi.fn()} onApplyText={vi.fn()} onApplyMedia={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit text preset Outro' }));

    const input = screen.getByRole('textbox', { name: 'Edit text preset' });
    fireEvent.change(input, { target: { value: 'See you next time' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save text preset' }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      id: 'custom-1',
      text: 'See you next time',
      name: 'See you next time',
    })));
  });

  it('lets a built-in preset be edited into a saved preset', async () => {
    const save = vi.spyOn(brandAssets, 'saveBrandAsset').mockResolvedValue(undefined);
    render(<BrandTab onApplyColor={vi.fn()} onApplyText={vi.fn()} onApplyMedia={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit text preset Title' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit text preset' }), { target: { value: 'Episode 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save text preset' }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      text: 'Episode 1',
    })));
  });
});
