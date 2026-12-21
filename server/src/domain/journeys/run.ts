// Running journeys: finding who triggers one, and moving one enrolment a step at a time. The DBOS workflow (workflows/journey-run.ts)
// calls `advanceEnrolment` in a recorded step and sleeps between calls; nothing in here retries a send.
import { and, eq } from 'drizzle-orm';
import { journeyEnrolments, journeys, type JourneyStep } from '../../db/schema/journeys.ts';
import { withBrand, withTenant } from '../../db/tenant.ts';
import { logger } from '../../log.ts';
import { audit } from '../audit/index.ts';
import { listBrands } from '../brands/index.ts';
import { attemptSend, depsNow, journeyOf, type Deps } from './send.ts';

export type Advance = { done: true } | { done: false; sleepMs: number };
const MIN = 60_000;
const DAY = 86_400_000;
/** A paused journey or an email waiting for its approval is looked at again this often. */
const RECHECK_MS = 10 * MIN;

type Finish = 'completed' | 'goal' | 'exited' | 'halted';
async function finish(brandId: string, id: string, state: Finish, reason: string | null, now: Date): Promise<Advance> {
  await withBrand(brandId, async (tx) => {
    await tx.update(journeyEnrolments).set({ state, reason, finishedAt: now }).where(and(eq(journeyEnrolments.id, id), eq(journeyEnrolments.brandId, brandId)));
    await audit(tx, { brandId, actor: 'system', action: `journeys.enrolment.${state}`, objectType: 'journey_enrolment', objectId: id, result: 'ok', ...(reason ? { reason } : {}) });
  });
  return { done: true };
}

const moveTo = (brandId: string, id: string, stepIndex: number) =>
  withBrand(brandId, (tx) => tx.update(journeyEnrolments).set({ stepIndex }).where(and(eq(journeyEnrolments.id, id), eq(journeyEnrolments.brandId, brandId))));

/** Does one thing for the enrolment and says what to do next: stop, or sleep and call again. Safe to call again after a crash. */
export async function advanceEnrolment(brandId: string, enrolmentId: string, deps: Deps = depsNow()): Promise<Advance> {
  const now = deps.now();
  const e = await withBrand(brandId, async (tx) => (await tx.select().from(journeyEnrolments).where(and(eq(journeyEnrolments.brandId, brandId), eq(journeyEnrolments.id, enrolmentId))))[0]);
  if (!e || e.state !== 'active') return { done: true };
  const j = await journeyOf(brandId, e.journeyId);
  if (j.state === 'ended') return finish(brandId, e.id, 'exited', 'the journey ended', now);
  if (now.getTime() - e.enrolledAt.getTime() > j.maxDays * DAY) return finish(brandId, e.id, 'exited', 'the journey ran its longest', now);
  if (j.state === 'paused') return { done: false, sleepMs: RECHECK_MS };

  const contact = await deps.contacts.snapshot(brandId, e.contactId);
  if (!contact) return finish(brandId, e.id, 'exited', 'the contact no longer exists', now);
  if (j.goal.type === 'stage' && contact.stage === j.goal.stage) return finish(brandId, e.id, 'goal', `reached ${j.goal.stage}`, now);

  const step: JourneyStep | undefined = j.steps[e.stepIndex];
  if (!step) return finish(brandId, e.id, 'completed', null, now);
  switch (step.kind) {
    case 'wait':
      await moveTo(brandId, e.id, e.stepIndex + 1);
      return { done: false, sleepMs: step.minutes * MIN };
    case 'branch': {
      const yes = step.condition.kind === 'replied' ? contact.replied : contact.stage === step.condition.stage;
      if ((yes ? step.ifTrue : step.ifFalse) === 'exit') return finish(brandId, e.id, 'exited', yes ? 'branch: yes' : 'branch: no', now);
      await moveTo(brandId, e.id, e.stepIndex + 1);
      return { done: false, sleepMs: 0 };
    }
    case 'message': {
      const o = await attemptSend(brandId, e.id, j, e.contactId, step, deps);
      switch (o.kind) {
        case 'sent':
          await moveTo(brandId, e.id, e.stepIndex + 1);
          return { done: false, sleepMs: 0 };
        case 'skipped':
          if (o.ends) return finish(brandId, e.id, 'exited', o.reason, now);
          await moveTo(brandId, e.id, e.stepIndex + 1);
          return { done: false, sleepMs: 0 };
        case 'defer':
          return { done: false, sleepMs: Math.max(MIN, o.until.getTime() - now.getTime()) };
        case 'wait':
          return { done: false, sleepMs: RECHECK_MS };
        case 'unknown':
          return finish(brandId, e.id, 'halted', 'a send has an unknown outcome: check it before anything else is sent', now);
        case 'failed':
          return finish(brandId, e.id, 'halted', o.reason, now);
      }
    }
  }
}

/**
 * Reads the journey's trigger since the last scan and enrols each contact who is in the audience and has email consent, once per journey.
 * Returns the new enrolments, whose workflows the caller starts.
 */
export async function scanJourney(brandId: string, journeyId: string, deps: Deps = depsNow()): Promise<string[]> {
  const j = await journeyOf(brandId, journeyId);
  if (j.state !== 'active') return [];
  const now = deps.now();
  const since = j.scannedAt ?? j.startedAt ?? now;
  const events = await deps.contacts.triggered(brandId, j.trigger, since);
  const out: string[] = [];
  for (const ev of new Map(events.map((x) => [x.contactId, x])).values()) {
    const [c, consent] = await Promise.all([deps.contacts.snapshot(brandId, ev.contactId), deps.contacts.consent(brandId, ev.contactId)]);
    if (!c || !consent.granted || !consent.evidence) continue; // no consent: never enrolled
    if (j.audience.stage && c.stage !== j.audience.stage) continue;
    const [row] = await withBrand(brandId, (tx) => tx.insert(journeyEnrolments).values({ brandId, journeyId, contactId: ev.contactId, enrolledAt: now }).onConflictDoNothing().returning({ id: journeyEnrolments.id }));
    if (row) out.push(row.id);
  }
  await withBrand(brandId, (tx) => tx.update(journeys).set({ scannedAt: now }).where(eq(journeys.id, journeyId)));
  return out;
}

/** Every active journey of every active brand: scans it and returns the new enrolments, whose workflows the caller starts. One failing brand does not stop the rest. */
export async function scanAll(deps: Deps = depsNow()): Promise<{ brandId: string; enrolmentId: string }[]> {
  const out: { brandId: string; enrolmentId: string }[] = [];
  for (const b of (await withTenant(listBrands)).filter((b) => b.status === 'active'))
    try {
      const active = await withBrand(b.id, (tx) => tx.select({ id: journeys.id }).from(journeys).where(and(eq(journeys.brandId, b.id), eq(journeys.state, 'active'))));
      for (const { id } of active) for (const enrolmentId of await scanJourney(b.id, id, deps)) out.push({ brandId: b.id, enrolmentId });
    } catch (err) {
      logger.error({ err, brandId: b.id }, 'journeys: scanning failed for one brand');
    }
  return out;
}
