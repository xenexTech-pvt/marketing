'use client';

import { Download, FileUp } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** The brand template the server builds from the catalogue, as a file download. */
export function TemplateLink({ brandId }: { brandId: string }) {
  return (
    <a href={`/api/brands/${brandId}/knowledge/template`} download="prachaar-brand-template.json" className="inline-flex items-center gap-1.5 text-sm font-medium text-action underline">
      <Download className="size-4" aria-hidden /> Download the JSON template
    </a>
  );
}

/** For a brand screen: fill it from a document the owner already has, through the upload and import on Sources. */
export function FromFile({ brandId, children }: { brandId: string; children: ReactNode }) {
  return (
    <section aria-label="Fill in from a file" className="panel flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4">
      <p className="max-w-[65ch] text-sm">{children}</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Link href={`/app/b/${brandId}/brand/sources`} className="btn btn-secondary h-9"><FileUp className="size-4" aria-hidden /> Upload on Sources</Link>
        <TemplateLink brandId={brandId} />
      </div>
    </section>
  );
}
