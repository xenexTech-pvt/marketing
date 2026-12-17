import { Suspense } from 'react';

// The screen reads the brand from the URL on the client, so it renders behind Suspense.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}
