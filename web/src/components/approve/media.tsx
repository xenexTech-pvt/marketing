import { TriangleAlert } from 'lucide-react';
import type { Preview } from './lib';

type Draft = NonNullable<Preview['draft']>;

/**
 * Every rendered file at its true shape: width and height come from the render, the box never
 * crops (object-contain) and never stretches (height auto). Carousel slides are listed in order.
 */
export function Media({ d }: { d: Draft }) {
  const own = d.kind === 'own';
  const groups = new Map<string, Draft['renders']>();
  // An own post is shown as uploaded, in the owner's order, whatever shape each file has.
  for (const r of d.renders) groups.set(own ? 'as uploaded' : r.ratio, [...(groups.get(own ? 'as uploaded' : r.ratio) ?? []), r]);
  const { slides, scenes } = d.content;
  return (
    <div className="grid gap-6">
      {[...groups].map(([ratio, list]) => {
        // The video first, then its scene stills (or the slides); only the stills are counted.
        const sorted = [...list].sort((a, b) => (own ? 0 : Number(b.type === 'video') - Number(a.type === 'video')) || a.index - b.index);
        const stills = sorted.filter((r) => r.type !== 'video').length;
        const word = d.kind === 'video' ? 'Scene' : own ? 'Photo' : 'Slide';
        return (
          <section key={ratio} aria-label={own ? 'Photos or video, as uploaded' : `Size ${ratio}`} className="grid gap-3">
            {!own && (groups.size > 1 || sorted.length > 1) ? <h3 className="text-sm font-semibold">Size {ratio} <span className="font-normal text-muted">· {sorted[0]!.width} × {sorted[0]!.height}</span></h3> : null}
            <ol className="flex flex-wrap items-start gap-4">
              {sorted.map((r) => {
                const text = own ? (d.content.media?.[r.index]?.alt ?? null) : r.type === 'video' ? scenes.map((s) => s.onScreenText).join(', ') : d.kind === 'video' ? scenes[r.index]?.onScreenText : slides[r.index]?.headline;
                const caption = r.type === 'video' ? 'Video' : stills > 1 || d.kind === 'video' || own ? `${word} ${r.index + 1} of ${stills}` : null;
                const label = own ? (caption ?? 'Image') : caption ? `${caption}, size ${ratio}` : `Image, size ${ratio}`;
                const alt = own ? (text || label) : text ? `${label}. Text: ${text}` : label;
                return (
                  <li key={`${r.type}-${r.index}`} className="grid gap-1.5" style={{ width: `min(100%, ${r.width >= r.height ? 28 : 18}rem)` }}>
                    <figure className="grid gap-1.5">
                      {r.type === 'video' ? (
                        <video src={r.url} controls preload="metadata" width={r.width} height={r.height} aria-label={alt} className="h-auto w-full rounded-md border border-line bg-panel" />
                      ) : (
                        <img src={r.url} alt={alt} width={r.width} height={r.height} className="h-auto w-full rounded-md border border-line bg-panel object-contain" />
                      )}
                      {caption && sorted.length > 1 ? <figcaption className="num text-xs text-muted">{caption}</figcaption> : null}
                    </figure>
                    {r.overflow ? <p className="flex items-start gap-1.5 text-xs text-danger"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />The text may not fit at this size.</p> : null}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
