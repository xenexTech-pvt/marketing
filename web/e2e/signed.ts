import { test as base } from '@playwright/test';
export * from '@playwright/test';
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const original = window.fetch.bind(window);
      window.fetch = (input, init) =>
        new URL(input instanceof Request ? input.url : String(input), location.href).pathname === '/api/me'
          ? Promise.resolve(Response.json({ user: { name: 'Test Owner' }, isOwner: true, brands: [] }))
          : original(input, init);
    });
    await use(page);
  },
});
