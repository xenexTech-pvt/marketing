import { Suspense } from 'react';
import { ResetPassword } from '@/components/app/auth-pages';

export default function Page() {
  return <Suspense fallback={null}><ResetPassword /></Suspense>;
}
