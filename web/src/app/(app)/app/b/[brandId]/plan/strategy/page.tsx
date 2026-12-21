import type { Metadata } from 'next';
import { StrategyView } from '@/components/plan/strategy';

export const metadata: Metadata = { title: 'Strategy' };

export default function Page() {
  return <StrategyView />;
}
