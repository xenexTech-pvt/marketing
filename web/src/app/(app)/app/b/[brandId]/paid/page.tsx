import type { Metadata } from 'next';
import { PaidView } from '@/components/paid/overview';

export const metadata: Metadata = { title: 'Paid media' };

export default function Page() {
  return <PaidView />;
}
