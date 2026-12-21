import type { Metadata } from 'next';
import { LearnView } from '@/components/results/learn';

export const metadata: Metadata = { title: 'Learn' };

export default function Page() {
  return <LearnView />;
}
