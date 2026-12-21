import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { auth, bootstrapping, normEmail } from '../src/auth/index.ts';
import { currentTenantId } from '../src/db/tenant.ts';
import { db, closeDb } from '../src/db/client.ts';
import { organization, member } from '../src/db/schema/index.ts';
import { config } from '../src/config.ts';

export async function firstOwner(email: string, name: string) {
  const id = await currentTenantId();
  const ctx = await auth().$context;
  await db().transaction(async (tx) => {
    const created = await tx
      .insert(organization)
      .values({ id, slug: config.TENANT_SLUG, name: config.TENANT_SLUG })
      .onConflictDoNothing()
      .returning();
    if (!created.length) throw Error('Already initialized');
    const u = await bootstrapping.run(true, () =>
      ctx.internalAdapter.createUser({ name, email: normEmail(email), emailVerified: true }, { method: 'email-password' }),
    );
    await tx.insert(member).values({ id: randomUUID(), organizationId: id, userId: u.id, role: 'owner' });
  });
}
if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
    const email = z.email().parse(values.email);
    await firstOwner(email, z.string().trim().min(1).parse(values.name));
    await auth().api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } });
    console.info('Check the owner inbox for the one-time password link.');
  } catch {
    console.error('Could not initialize owner. Check arguments and organization status. For an existing owner use Forgot password.');
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
