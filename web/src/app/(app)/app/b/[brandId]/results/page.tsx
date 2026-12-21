import type { Metadata } from 'next';
import { ResultsView } from '@/components/results/overview';

export const metadata: Metadata = { title: 'Results' };

export default function Page() {
  return <ResultsView />;
}
