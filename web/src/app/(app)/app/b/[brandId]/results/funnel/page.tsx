import type { Metadata } from 'next';
import { FunnelView } from '@/components/results/funnel';

export const metadata: Metadata = { title: 'Funnel and revenue' };

export default function Page() {
  return <FunnelView />;
}
