import { Suspense } from 'react';
import { ResultsTabs } from '@/components/results/tabs';

// The screens read the brand from the URL on the client, so they render behind Suspense.
export default function ResultsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <ResultsTabs />
      {children}
    </Suspense>
  );
}
