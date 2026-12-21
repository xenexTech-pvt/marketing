import type { Metadata } from 'next';
import { AudienceRoute } from '@/components/brand/audience-route';

export const metadata: Metadata = { title: 'Audience segments' };

export default function AudiencePage() {
  return <AudienceRoute />;
}
