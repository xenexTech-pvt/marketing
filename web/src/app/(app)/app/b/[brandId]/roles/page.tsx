import type { Metadata } from 'next';
import { RolesView } from '@/components/roles/view';

export const metadata: Metadata = { title: 'AI roles' };

export default function Page() {
  return <RolesView />;
}
