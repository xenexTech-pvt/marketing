import type { Metadata } from 'next';
import { Models } from '@/components/settings/models';

export const metadata: Metadata = { title: 'Models' };

export default function Page() {
  return <Models />;
}
