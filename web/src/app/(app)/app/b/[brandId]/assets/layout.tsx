import { Suspense } from 'react';

// The screen reads the brand and its filters from the URL on the client, so it renders behind Suspense.
export default function AssetsLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}
