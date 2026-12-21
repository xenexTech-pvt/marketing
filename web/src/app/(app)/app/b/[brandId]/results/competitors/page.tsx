import type { Metadata } from 'next';
import { CompetitorsView } from '@/components/results/competitors';

export const metadata: Metadata = { title: 'Competitors' };

export default function Page() {
  return <CompetitorsView />;
}
