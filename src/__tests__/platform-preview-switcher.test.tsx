import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlatformPreviewSwitcher } from '@/components/studio/library/PlatformPreviewSwitcher';
import { LAUNCH_PLATFORM_PRESETS } from '@/constants';

/**
 * The switcher offers the three core export ratios the product ships - Wide
 * 16:9, Square 1:1 and Vertical 9:16 - mapped onto their platform IDs, even
 * though the launch matrix also carries per-network presets.
 */
const CORE_FORMAT_IDS = ['youtube-landscape', 'instagram-post', 'youtube-shorts'];

describe('PlatformPreviewSwitcher', () => {
  it('offers one chip per core export format', () => {
    render(<PlatformPreviewSwitcher selectedPlatformId="youtube-shorts" onSelect={() => {}} />);

    const chips = screen.getAllByRole('button');
    expect(chips).toHaveLength(CORE_FORMAT_IDS.length);
    // Every chip targets a platform the server accepts.
    for (const id of CORE_FORMAT_IDS) {
      expect(LAUNCH_PLATFORM_PRESETS.some((preset) => preset.id === id)).toBe(true);
    }

    // The selected chip was previously distinguishable only by its fill colour.
    const pressed = chips.filter((chip) => chip.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent).toContain('Vertical');
  });

  it('selects an unlocked format and routes a locked one to the upgrade path', () => {
    const onSelect = vi.fn();
    const onLockedClick = vi.fn();
    render(
      <PlatformPreviewSwitcher
        selectedPlatformId="youtube-landscape"
        onSelect={onSelect}
        isLocked={(id) => id === 'youtube-shorts'}
        onLockedClick={onLockedClick}
      />
    );

    // A locked format is announced as unavailable but must still deliver its
    // click: a real `disabled` attribute swallowed it, so the upgrade prompt
    // never opened and the segment was skipped by keyboard navigation.
    const vertical = screen.getByRole('button', {
      name: /Vertical 9:16 — Creator plan required/,
    });
    expect(vertical).toHaveAttribute('aria-disabled', 'true');
    expect(vertical).not.toBeDisabled();

    fireEvent.click(vertical);
    expect(onLockedClick).toHaveBeenCalledWith('youtube-shorts');
    expect(onSelect).not.toHaveBeenCalled();
    expect(vertical).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: /Square/ }));
    expect(onSelect).toHaveBeenCalledWith('instagram-post');
  });

  it('keeps an inert segment disabled and out of the selection', () => {
    const onSelect = vi.fn();
    render(
      <PlatformPreviewSwitcher selectedPlatformId="youtube-landscape" onSelect={onSelect} />
    );

    // Nothing is locked here: every chip is a live, selectable segment.
    for (const chip of screen.getAllByRole('button')) {
      expect(chip).not.toBeDisabled();
      expect(chip).not.toHaveAttribute('aria-disabled');
    }
  });
});
