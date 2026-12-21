import type { Metadata } from 'next';
import { ExperimentsView } from '@/components/results/experiments';

export const metadata: Metadata = { title: 'Experiments' };

export default function Page() {
  return <ExperimentsView />;
}
