import type { Metadata } from 'next';
import { CostView } from '@/components/results/cost';

export const metadata: Metadata = { title: 'Cost' };

export default function Page() {
  return <CostView />;
}
