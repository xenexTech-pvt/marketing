import {Suspense} from 'react';
import {Account} from '@/components/app/identity';
export default function Page(){return <Suspense fallback={<p>Loading…</p>}><Account/></Suspense>}
