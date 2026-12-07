import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * GEO/AEO regression suite for the landing page copy.
 *
 * AI answer engines cite pages whose category keywords, comparison tables and
 * pricing facts are present as static text. These assertions pin the pieces
 * that were added for that purpose so a later copy edit cannot silently drop
 * them.
 */

const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated', update: vi.fn() }),
  signOut: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={typeof href === 'string' ? href : '#'} {...rest}>
      {children}
    </a>
  ),
}));

import LandingPage from '@/app/page';

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ country: 'US', currency: 'USD', monthly: 7.99, yearly: 65.99 }),
  });
  if (typeof Element.prototype.getAnimations !== 'function') {
    Element.prototype.getAnimations = (() => []) as typeof Element.prototype.getAnimations;
  }
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});

function jsonLdScripts(): Record<string, unknown>[] {
  return Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map(
    (node) => JSON.parse(node.textContent ?? '{}') as Record<string, unknown>,
  );
}

describe('landing page GEO/AEO copy', () => {
  it('states the category keywords in the hero subheadline and keeps the headline', () => {
    render(<LandingPage />);

    expect(document.querySelector('h1')?.textContent).toContain('3 Hours');
    const lede = document.querySelector('.lsx-lede');
    expect(lede?.textContent).toContain('voice-activated teleprompter');
    expect(lede?.textContent).toContain('no-timeline video editor');
  });

  it('renders the operational waste section as a two-column comparison table', () => {
    render(<LandingPage />);

    const section = document.getElementById('operational-waste');
    if (!section) throw new Error('Operational waste section was not rendered');
    const scope = within(section);

    const table = scope.getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual([
      'Traditional Video Workflow',
      'SupersmartX Studio Workflow',
    ]);
    // Header row + four comparison rows.
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(scope.getByText(/voice-sync cadence prompting/i)).toBeInTheDocument();
    expect(scope.getByText(/16:9, 9:16, 1:1, and 4:5/i)).toBeInTheDocument();
  });

  it('shows the annual Creator price in visible text without a toggle click', async () => {
    render(<LandingPage />);

    const section = document.getElementById('pricing');
    if (!section) throw new Error('Pricing section was not rendered');

    // The annual note is the element that carries both the price and the
    // saving, in every billing-period state.
    const annualNote = await waitFor(() => {
      const note = section.querySelector('.lsx-pricing-note--annual');
      if (!note) throw new Error('Annual price note was not rendered');
      return note;
    });
    expect(annualNote.textContent).toContain('$65.99/year');
    expect(annualNote.textContent).toContain('Save 31%');
  });

  it('keeps the Free export limit identical in the pricing card and the FAQ', async () => {
    render(<LandingPage />);

    const pricing = document.getElementById('pricing');
    const faq = document.getElementById('faq');
    if (!pricing || !faq) throw new Error('Pricing or FAQ section was not rendered');

    const limit = '720p exports with a watermark';
    expect(within(pricing).getByText(limit)).toBeInTheDocument();
    await waitFor(() => {
      const answer = within(faq).getByText(/How much does SupersmartX Studio cost/);
      const details = answer.closest('details');
      expect(details?.textContent).toContain(limit);
      expect(details?.textContent).toContain('$65.99 per year');
      // The FAQ must not reintroduce a platform qualifier the card omits.
      expect(details?.textContent).not.toContain('YouTube 16:9');
    });
  });

  it('publishes the new high-intent FAQs in the FAQPage schema', () => {
    render(<LandingPage />);

    const faqPage = jsonLdScripts().find((entry) => entry['@type'] === 'FAQPage');
    expect(faqPage).toBeDefined();
    const questions = (faqPage?.mainEntity as Array<{ name: string }>).map((q) => q.name);

    expect(questions).toContain('How does the voice-paced teleprompter work?');
    expect(questions).toContain(
      'Is SupersmartX Studio good for Instagram Reels, YouTube Shorts, and TikTok?',
    );
    expect(questions).toContain(
      'How is SupersmartX Studio different from desktop editors like CapCut or Premiere?',
    );
  });

  it('publishes SoftwareApplication pricing schema for Free and Creator', async () => {
    render(<LandingPage />);

    await waitFor(() => {
      const app = jsonLdScripts().find(
        (entry) => entry['@type'] === 'SoftwareApplication',
      );
      expect(app).toBeDefined();
      const offers = (app?.offers as { offers: Array<Record<string, unknown>> }).offers;
      const free = offers.find((offer) => offer.name === 'Free');
      const monthly = offers.find((offer) => offer.name === 'Creator (monthly)');
      const yearly = offers.find((offer) => offer.name === 'Creator (annual)');

      expect(free?.price).toBe(0);
      expect(monthly?.price).toBe(7.99);
      expect(yearly?.price).toBe(65.99);
      expect(monthly?.priceCurrency).toBe('USD');
    });
  });
});
