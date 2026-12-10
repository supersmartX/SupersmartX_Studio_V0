import type { Metadata } from 'next';
import { StudioLanding } from '@/components/studio/common/StudioLanding';

export const metadata: Metadata = {
  title: 'Studio — SupersmartX Studio',
};

export const dynamic = 'force-dynamic';

/**
 * Studio is the single creation entry point: Record New, Import Video,
 * Open Project, plus the lightest recents view. The record workspace lives
 * at /studio/record; the editor at /studio/editor/[projectId].
 */
export default function StudioPage() {
  return <StudioLanding />;
}
