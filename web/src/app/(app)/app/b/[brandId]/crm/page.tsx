import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Crm } from '@/components/crm/crm';

export const metadata: Metadata = { title: 'CRM and leads' };

export default function CrmPage() {
  return (
    <Suspense fallback={null}>
      <Crm />
    </Suspense>
  );
}
