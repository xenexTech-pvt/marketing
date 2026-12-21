import { Suspense } from 'react';
import { SignIn } from '@/components/app/auth-pages';

export default function Page() {
  return <Suspense fallback={null}><SignIn /></Suspense>;
}
