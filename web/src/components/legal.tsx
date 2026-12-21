import { Lockup } from '@/components/brand';

export const CONTACT = 'prachaar@xenextech.com';
export const UPDATED = '22 December 2026';

/** The frame of a legal page on the public site: the logo home, the text, and links between the two pages. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <header className="legal__bar">
        <div className="wrap">
          <a href="/" aria-label="Prachaar home"><Lockup className="logo logo--full" sizes="160px" /></a>
        </div>
      </header>
      <main id="top" className="legal">
        <div className="wrap legal__body">
          <h1>{title}</h1>
          <p className="legal__updated">Last updated {UPDATED}</p>
          {children}
        </div>
      </main>
      <footer className="legal__foot">
        <div className="wrap">
          <a href="/privacy">Privacy policy</a>
          <a href="/data-deletion">Delete your data</a>
          <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
          <span>&copy; 2026 Prachaar</span>
        </div>
      </footer>
    </>
  );
}
