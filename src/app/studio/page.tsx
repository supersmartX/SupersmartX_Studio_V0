import type { Metadata } from 'next';
import { StudioLanding } from '@/components/studio/common/StudioLanding';

export const metadata: Metadata = {
  title: 'Studio — SupersmartX Studio',
};

export const dynamic = 'force-dynamic';

/**
 * Studio is the single creation entry point: Record, Edit, and Stream cards.
 * Record opens the teleprompter recording workspace at /studio/record; Edit
 * opens /projects to cut an existing project; Stream is disabled (coming
 * soon). Recents sit below for picking up where you left off.
 */
export default function StudioPage() {
  return <StudioLanding />;
}
