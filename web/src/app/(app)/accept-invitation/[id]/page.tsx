import {Suspense} from 'react';
import {SignIn} from '@/components/app/identity';
export default function Page(){return <Suspense fallback={<p>Loading…</p>}><SignIn/></Suspense>}
