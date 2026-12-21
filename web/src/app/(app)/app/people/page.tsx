import {Suspense} from 'react';
import {People} from '@/components/app/identity';
export default function Page(){return <Suspense fallback={<p>Loading…</p>}><People/></Suspense>}
