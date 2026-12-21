import { test as base, type Page } from '@playwright/test';
export * from '@playwright/test';

/** What /api/me answers unless a spec says otherwise: the tenant Owner. */
export const OWNER_ME = { user: { id: 'u-owner', name: 'Test Owner', email: 'owner@example.test', twoFactorEnabled: false }, isOwner: true, tenantId: 't-1', brands: [], googleEnabled: false };

/** Makes /api/me answer as this person (a spec's own `page.route` cannot, the fetch below answers first). Call before `page.goto`. */
export const signInAs = (page: Page, me: object) => page.addInitScript((m) => { (window as unknown as { __ME__: object }).__ME__ = m; }, me);
/** A person with this role on one brand. */
export const roleOn = (brandId: string, role: 'viewer' | 'editor' | 'approver', o: object = {}) =>
  ({ ...OWNER_ME, user: { ...OWNER_ME.user, id: 'u-1', name: 'Test Person', email: 'person@example.test' }, isOwner: false, brands: [{ id: brandId, role }], ...o });

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript((owner) => {
      const original = window.fetch.bind(window);
      window.fetch = (input, init) =>
        new URL(input instanceof Request ? input.url : String(input), location.href).pathname === '/api/me'
          ? Promise.resolve(Response.json((window as unknown as { __ME__?: object }).__ME__ ?? owner))
          : original(input, init);
    }, OWNER_ME);
    await use(page);
  },
});
