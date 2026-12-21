import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Seo } from '@/components/seo/seo';

export const metadata: Metadata = { title: 'SEO and GEO' };

export default function SeoPage() {
  return (
    <Suspense fallback={null}>
      <Seo />
    </Suspense>
  );
}
