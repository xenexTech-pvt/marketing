import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Inbox } from '@/components/inbox/inbox';

export const metadata: Metadata = { title: 'Messages' };

export default function InboxPage() {
  return (
    <Suspense fallback={null}>
      <Inbox />
    </Suspense>
  );
}
