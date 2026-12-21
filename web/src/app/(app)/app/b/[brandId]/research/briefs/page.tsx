import type { Metadata } from 'next';
import { Briefs } from '@/components/research/briefs';

export const metadata: Metadata = { title: 'Research briefs' };

export default function BriefsPage() {
  return <Briefs />;
}
