import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { launchTestWorkflows, testDb, type TestDb } from '../../../test/helpers.ts';
import { mockAi } from '../../ai/index.ts';
import { withBrand } from '../../db/tenant.ts';
import { BudgetError, ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { enterFact } from '../knowledge/index.ts';
import { getCampaign } from '../plan/index.ts';
import { cancelBrief, confirmBrief as startBrief, createBrief, exportBrief, getBrief, retryBrief, turnIntoCampaign } from './briefs.ts';
import { listOpportunities } from './opportunities.ts';

let t: TestDb;
let stop:()=>Promise<void>;
async function confirmBrief(brand:string,id:string){
 await startBrief(brand,id);
 const read=()=>withBrand(brand,tx=>getBrief(tx,brand,id));
 await expect.poll(async()=>(await read()).state,{timeout:15000}).not.toBe('running');
 return read();
}
beforeAll(async () => {
  t = await testDb();stop=await launchTestWorkflows(t);
});
afterAll(async()=>{await stop();await t.close()});
afterEach(() => mockAi.reset());

const IN = { question: 'What do gift buyers worry about?', scope: 'The Valley', budgetCapNpr: 300, freshnessMonths: 6 };
async function seed(brand: string) {
  const a = await withBrand(brand, (tx) => enterFact(tx, brand, { section: 'positioning', field: 'proof', value: 'Hand-woven pashmina', language: 'en' }));
  const [c] = await t.adminQuery(`select gen_random_uuid() as id`);
  await t.adminQuery(
    `insert into observations (tenant_id, brand_id, competitor_id, run_id, type, summary, after, url, confidence, observed_at)
     values ($1, $2, $3, gen_random_uuid(), 'price_change', 'Price dropped', '{"quote":"Rs 4,500","sourceId":"x"}', 'https://r.example/', 'high', now())`,
    [t.tenantId, brand, c.id],
  );
  return a;
}
const answer = (o = {}) => ({
  findings: [{ title: 'Provenance matters', detail: 'Buyers ask', confidence: 'high', evidence: ['e1', 'e2'] }, { title: 'One source claim', detail: 'x', confidence: 'high', evidence: ['e2'] }, { title: 'Made up', detail: 'x', confidence: 'high', evidence: ['e9'] }],
  assumptions: ['Sample skews online'], limits: ['No data outside the Valley'], ...o,
});
const run = (brand: string) => withBrand(brand, (tx) => createBrief(tx, brand, IN));

describe('create', () => {
  it('prices the call and waits for confirmation without calling the model', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    expect(b).toMatchObject({ state: 'awaiting_approval', question: IN.question, counts: { evidence: 2 } });
    expect(Number(b.estimate!.npr)).toBeGreaterThan(0);
    expect(mockAi.calls).toHaveLength(0);
  });

  it('refuses with nothing to research from, an estimate above the cap, and a short question', async () => {
    const brand = await t.makeBrand();
    await expect(run(brand)).rejects.toBeInstanceOf(ValidationError);
    await seed(brand);
    await expect(withBrand(brand, (tx) => createBrief(tx, brand, { ...IN, budgetCapNpr: 0.0001 }))).rejects.toThrow(/above your cap/);
    await expect(withBrand(brand, (tx) => createBrief(tx, brand, { ...IN, question: 'x' }))).rejects.toBeInstanceOf(ValidationError);
    expect(await t.adminQuery(`select 1 from research_briefs where brand_id = $1`, [brand])).toHaveLength(0);
  });
});

describe('confirm', () => {
  it('runs the call, keeps cited findings with labels, builds the register and records the cost', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    mockAi.queue(answer());
    const done = await confirmBrief(brand, b.id);
    expect(done.state).toBe('completed');
    expect(done.findings.map((f) => [f.id, f.hypothesis, f.confidence])).toEqual([['F1', false, 'high'], ['F2', true, 'low']]);
    expect(done.sources.map((s) => s.id)).toEqual(['SRC-01', 'SRC-02']);
    expect(done.assumptions).toEqual(['Sample skews online']);
    expect(done.limits[0]).toBe('No data outside the Valley');
    expect(done.limits.join(' ')).toMatch(/1 proposed finding was dropped/);
    expect(done.counts).toMatchObject({ findings: 2, dropped: 1 });
    expect(Number(done.actual!.npr)).toBeGreaterThan(0);
    expect(await t.adminQuery(`select 1 from cost_events where run_type = 'research_brief' and run_id = $1`, [b.id])).not.toHaveLength(0);
    const prompt = mockAi.calls[0]!.parts.map((x) => (x.type === 'text' ? x.text : '')).join('');
    expect(prompt).toContain('Hand-woven pashmina');
    expect(mockAi.calls[0]!.tools).toBeUndefined();
  });

  it('confirms once: a second confirm is a conflict and makes no second call', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    mockAi.queue(answer());
    await confirmBrief(brand, b.id);
    await expect(confirmBrief(brand, b.id)).rejects.toBeInstanceOf(ConflictError);
    expect(mockAi.calls).toHaveLength(1);
  });

  it('fails final on a refusal, and retryable on an unreadable answer that can be retried and confirmed again', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const a = await run(brand);
    mockAi.queue(mockAi.refusal);
    expect((await confirmBrief(brand, a.id)).state).toBe('failed_final');
    await expect(withBrand(brand, (tx) => retryBrief(tx, brand, a.id))).rejects.toBeInstanceOf(ConflictError);

    const b = await run(brand);
    mockAi.queue('not json'); // an unreadable answer may come out differently next time
    const failed = await confirmBrief(brand, b.id);
    expect(failed).toMatchObject({ state: 'failed_retryable' });
    expect(failed.error).toBeTruthy();
    const again = await withBrand(brand, (tx) => retryBrief(tx, brand, b.id));
    expect(again).toMatchObject({ state: 'awaiting_approval', error: null });
    mockAi.queue(answer());
    expect((await confirmBrief(brand, b.id)).state).toBe('completed');
  });

  it('refuses when the estimate is above this month\'s cap', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    await t.adminQuery(`update research_briefs set estimate = '{"usd":"9999.0000","npr":"999999.00"}', budget_cap_npr = 9999999 where id = $1`, [b.id]);
    await expect(confirmBrief(brand, b.id)).rejects.toBeInstanceOf(BudgetError);
    expect(mockAi.calls).toHaveLength(0);
  });

  it('cancels a waiting brief and nothing else', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    expect((await withBrand(brand, (tx) => cancelBrief(tx, brand, b.id))).state).toBe('cancelled');
    await expect(confirmBrief(brand, b.id)).rejects.toBeInstanceOf(ConflictError);
    await expect(withBrand(brand, (tx) => cancelBrief(tx, brand, b.id))).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('export and hand-off', () => {
  it('exports a finished brief as CSV and refuses an unfinished one', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    await expect(withBrand(brand, (tx) => exportBrief(tx, brand, b.id))).rejects.toBeInstanceOf(ConflictError);
    mockAi.queue(answer());
    await confirmBrief(brand, b.id);
    const { filename, csv } = await withBrand(brand, (tx) => exportBrief(tx, brand, b.id));
    expect(filename).toMatch(/^research-\d{4}-\d\d-\d\d-[0-9a-f]{8}\.csv$/);
    expect(csv).toContain('"F1","Provenance matters"');
  });

  it('turns findings into a draft campaign on an accepted opportunity, once', async () => {
    const brand = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    mockAi.queue(answer());
    await confirmBrief(brand, b.id);
    const { brief, campaign } = await withBrand(brand, (tx) => turnIntoCampaign(tx, brand, b.id, { objective: 'consideration' }));
    expect(brief.campaignId).toBe(campaign.id);
    expect(campaign).toMatchObject({ name: IN.question, objective: 'consideration', status: 'draft' });
    await withBrand(brand, async (tx) => {
      expect((await getCampaign(tx, brand, campaign.id)).opportunityId).toBeTruthy();
      const opp = (await listOpportunities(tx, brand, 'accepted')).find((o) => o.id === campaign.opportunityId)!;
      expect(opp.hypothesis).toContain('F2 (hypothesis)');
      expect(opp.hypothesis).toContain('F1 (high confidence)');
    });
    await expect(withBrand(brand, (tx) => turnIntoCampaign(tx, brand, b.id, { objective: 'awareness' }))).rejects.toBeInstanceOf(ConflictError);
  });

  it('will not turn an unfinished brief into a campaign, and does not find another brand\'s brief', async () => {
    const brand = await t.makeBrand();
    const other = await t.makeBrand();
    await seed(brand);
    const b = await run(brand);
    await expect(withBrand(brand, (tx) => turnIntoCampaign(tx, brand, b.id, { objective: 'awareness' }))).rejects.toBeInstanceOf(ConflictError);
    await expect(withBrand(other, (tx) => getBrief(tx, other, b.id))).rejects.toBeInstanceOf(NotFoundError);
  });
});

it('discards a late answer after cancellation and records the spend',async()=>{
 const brand=await t.makeBrand();
 await seed(brand);
 const b=await run(brand);
 let release!:()=>void;
 const held=new Promise<void>(resolve=>{release=resolve});
 mockAi.queue(held.then(()=>answer()));
 try{
  const active=await startBrief(brand,b.id);
  expect(active.state).toBe('running');
  await expect.poll(()=>mockAi.calls.length,{timeout:10000}).toBe(1);
  await withBrand(brand,tx=>cancelBrief(tx,brand,b.id));
 }finally{release()}
 const read=()=>withBrand(brand,tx=>getBrief(tx,brand,b.id));
 await expect.poll(async()=>(await read()).actual,{timeout:10000}).not.toBeNull();
 expect(await read()).toMatchObject({state:'cancelled',findings:[]});
});
