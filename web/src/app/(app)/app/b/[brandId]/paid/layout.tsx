import { Suspense } from 'react';

// The screens read the brand from the URL on the client, so they render behind Suspense.
export default function PaidLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}
