import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from '../../../test/helpers.ts';
import { config } from '../../config.ts';
import { withBrand } from '../../db/tenant.ts';
import { openChannelSecret, saveChannelSecret } from './channel-secrets.ts';
import { createChannel } from './channels.ts';

let t: TestDb;
const original = config.SECRETS_KEY;
beforeAll(async () => {
  config.SECRETS_KEY = randomBytes(32).toString('base64');
  t = await testDb();
});
afterAll(async () => {
  config.SECRETS_KEY = original;
  await t.close();
});

async function channel() {
  const brand = await t.makeBrand();
  const c = await withBrand(brand, (tx) => createChannel(tx, brand, { platform: 'facebook', accountName: 'Acme Nepal' }));
  return { brand, id: c.id };
}
const save = (brand: string, id: string, token: string) => withBrand(brand, (tx) => saveChannelSecret(tx, brand, id, { token }));
const read = (brand: string, id: string) => withBrand(brand, (tx) => openChannelSecret(tx, brand, id));

describe('channel secrets', () => {
  it('saves and opens a secret', async () => {
    const { brand, id } = await channel();
    expect(await read(brand, id)).toBeNull();
    await save(brand, id, 'tok-123');
    expect(await read(brand, id)).toEqual({ token: 'tok-123' });
  });

  it('saving again replaces it', async () => {
    const { brand, id } = await channel();
    await save(brand, id, 'tok-1');
    await save(brand, id, 'tok-2');
    expect(await read(brand, id)).toEqual({ token: 'tok-2' });
    expect(await t.adminQuery('select 1 from channel_secrets where channel_id = $1', [id])).toHaveLength(1);
  });

  it('another brand cannot open it', async () => {
    const { brand, id } = await channel();
    await save(brand, id, 'tok-123');
    const other = await t.makeBrand();
    expect(await read(other, id)).toBeNull();
  });

  it("another brand cannot give the channel a secret: the row always carries the channel's brand", async () => {
    const { brand, id } = await channel();
    const other = await t.makeBrand();
    await expect(save(other, id, 'tok-other')).rejects.toThrow(/channel/);
    expect(await t.adminQuery('select 1 from channel_secrets where channel_id = $1', [id])).toEqual([]);
    expect(await read(brand, id)).toBeNull();
  });

  it('the stored value is not the token', async () => {
    const { brand, id } = await channel();
    await save(brand, id, 'tok-123');
    const rows = await t.adminQuery<{ sealed: string }>('select sealed from channel_secrets');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.sealed).not.toContain('tok-123');
  });
});
