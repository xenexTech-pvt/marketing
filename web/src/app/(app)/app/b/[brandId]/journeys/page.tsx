import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Journeys } from '@/components/journeys/journeys';

export const metadata: Metadata = { title: 'Journeys' };

export default function JourneysPage() {
  return (
    <Suspense fallback={null}>
      <Journeys />
    </Suspense>
  );
}
