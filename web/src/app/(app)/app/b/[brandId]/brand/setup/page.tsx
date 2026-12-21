import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SetupWizard } from '@/components/brand/setup';

export const metadata: Metadata = { title: 'Set up the brand' };

export default function SetupPage() {
  return (
    <Suspense fallback={null}>
      <SetupWizard />
    </Suspense>
  );
}
