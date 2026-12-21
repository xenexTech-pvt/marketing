import type { Metadata } from 'next';
import { CostView } from '@/components/costs/view';

export const metadata: Metadata = { title: 'Cost and usage' };

export default function Page() {
  return <CostView />;
}
