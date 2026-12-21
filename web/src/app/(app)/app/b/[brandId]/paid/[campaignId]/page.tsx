import type { Metadata } from 'next';
import { CampaignView } from '@/components/paid/campaign';

export const metadata: Metadata = { title: 'Ad campaign' };

export default function Page() {
  return <CampaignView />;
}
