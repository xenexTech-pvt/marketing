import { Suspense } from 'react';
import { AcceptInvitation } from '@/components/app/auth-pages';

export default function Page() {
  return <Suspense fallback={null}><AcceptInvitation /></Suspense>;
}
