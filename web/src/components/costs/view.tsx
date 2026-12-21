'use client';

import Link from 'next/link';
import { Async, MoneyText, PageHeader, StateBlock, useBrandId } from '@/components/app';
import { downloadText, toCsv } from '@/lib/csv';
import { label } from '@/lib/labels';
import { groupNpr, nprText } from '@/lib/money';
import { DailyChart } from './daily-chart';
import { addNpr, byTask, monthDays, projectNpr, ratio, useCosts, type Costs } from './lib';

const MARKS = [50, 75, 90, 100];

export function CostView() {
  const brandId = useBrandId()!;
  const q = useCosts(brandId);
  return (
    <>
      <PageHeader
        title="Cost and usage"
        description="What this brand's AI work has cost this month: every model and search call, with what failed. Each call is priced at the rate it was made at."
        actions={q.data ? <button type="button" className="btn btn-secondary" onClick={() => exportReport(q.data)} disabled={q.data.runs.length === 0}>Export cost report</button> : null}
      />
      <Async q={q} what="cost and usage" rows={5}>
        {(c) =>
          c.runs.length === 0 ? (
            <StateBlock state="empty" title="No cost recorded yet" action={<Link href={`/app/b/${brandId}/plan`} className="btn btn-primary">Open Plan</Link>}>
              Cost appears once a model or search call runs. Nothing paid has run for this brand in {c.month}. An estimate shows before anything paid runs.
            </StateBlock>
          ) : (
            <Body c={c} />
          )
        }
      </Async>
    </>
  );
}

function Body({ c }: { c: Costs }) {
  const { days, elapsed, dates } = monthDays(c.month, new Date());
  const spend = new Map(c.daily.map((d) => [d.date, d.cost.npr]));
  const today = new Date().toISOString().slice(0, 10);
  const used = c.cap.npr === '0.00' ? 0 : 100 - ratio(c.remaining.npr, c.cap.npr);
  const capReached = c.remaining.npr === '0.00';
  const failedShare = ratio(c.failed.npr, c.total.npr);
  const tasks = byTask(c.runs);
  return (
    <div className="grid gap-6">
      {capReached ? (
        <StateBlock state="error" size="inline" title="The monthly AI cap is reached">
          Paid model and search calls are refused until next month. Local work continues. The cap is set by the server's <code>AI_MONTHLY_CAP_NPR</code> and cannot be raised from here.
        </StateBlock>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="This month">
        <Stat term="Spent this month" note={`${c.month}, this brand, UTC`}><MoneyText value={c.total} /></Stat>
        <Stat term="Projected for the month" note={`at the pace of the ${elapsed} day${elapsed === 1 ? '' : 's'} so far`}>
          <span className="num" title="A straight-line projection, not an estimate of planned work">{nprText(projectNpr(c.total.npr, elapsed, days))}</span>
        </Stat>
        <Stat term="Left of the monthly cap" note={`of ${nprText(c.cap.npr)}, shared by every brand`}><MoneyText value={c.remaining} /></Stat>
        <Stat term="Failed calls" note={`${failedShare.toFixed(1)}% of what was spent`}><MoneyText value={c.failed} /></Stat>
      </dl>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid gap-6">
          <Section title="Daily spend, NPR">
            <DailyChart dates={dates} spend={spend} today={today} />
          </Section>

          <Section title="By task">
            <Table
              head={['Task', 'Runs', 'Calls', 'Failed', 'Cost']}
              rows={tasks.map((t) => [label(t.runType), t.runs, t.calls, t.failedCalls, <span key="c" className="num">NPR {groupNpr(t.cost)}</span>])}
            />
          </Section>

          <Section title="By model">
            <Table
              head={['Model', 'Calls', 'Failed', 'Tokens in / out', 'Cost']}
              rows={c.models.map((m) => [
                <span key="m" className="font-mono text-xs">{m.provider}:{m.model}</span>, m.calls, m.failedCalls,
                <span key="t" className="num">{m.inputTokens.toLocaleString('en')} / {m.outputTokens.toLocaleString('en')}</span>,
                <MoneyText key="c" value={m.cost} />,
              ])}
            />
          </Section>

          <Section title="By run">
            <Table
              head={['Run', 'Last call', 'Calls', 'Failed', 'Cost']}
              rows={c.runs.map((r) => [
                <span key="r"><span className="font-medium">{label(r.runType)}</span> <span className="font-mono text-xs text-muted">{r.runId.slice(0, 8)}</span></span>,
                <time key="l" dateTime={r.lastAt} className="num">{r.lastAt.slice(0, 16).replace('T', ' ')} UTC</time>, r.calls, r.failedCalls,
                <MoneyText key="c" value={r.cost} />,
              ])}
            />
          </Section>
        </div>

        <Section title="Budget">
          <div className="grid gap-3">
            <div className="flex justify-between gap-3 text-sm"><span className="text-muted">Monthly cap</span><span className="font-medium">{nprText(c.cap.npr)}</span></div>
            <div className="flex justify-between gap-3 text-sm"><span className="text-muted">Used, all brands</span><span className="num font-medium">{used.toFixed(0)}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Share of the monthly cap used" aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100}>
              <div className={`h-full ${capReached ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${Math.min(used, 100)}%` }} />
            </div>
            <ul className="flex flex-wrap gap-1.5" aria-label="Cap thresholds">
              {MARKS.map((m) => (
                <li key={m} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${used >= m ? (m === 100 ? 'bg-danger/10 text-danger' : 'bg-highlight/40 text-ink') : 'bg-ink/5 text-muted'}`}>
                  {m}% {used >= m ? 'reached' : 'not reached'}{m === 100 ? ', stops spend' : ''}
                </li>
              ))}
            </ul>
          </div>
        </Section>
      </div>
    </div>
  );
}

function exportReport(c: Costs) {
  const rows = [
    ...c.runs.map((r) => ['run', r.runType, r.runId, r.calls, r.failedCalls, r.inputTokens, r.outputTokens, r.cost.npr, r.cost.usd]),
    ...c.models.map((m) => ['model', m.provider, m.model, m.calls, m.failedCalls, m.inputTokens, m.outputTokens, m.cost.npr, m.cost.usd]),
    ...c.daily.map((d) => ['day', '', d.date, d.calls, '', '', '', d.cost.npr, d.cost.usd]),
  ];
  downloadText(`cost-${c.month}.csv`, toCsv(['kind', 'type_or_provider', 'id_or_model_or_day', 'calls', 'failed_calls', 'input_tokens', 'output_tokens', 'cost_npr', 'cost_usd'], rows));
}

function Stat({ term, note, children }: { term: string; note: string; children: React.ReactNode }) {
  return (
    <div className="panel grid gap-1 px-4 py-3">
      <dt className="text-sm text-muted">{term}</dt>
      <dd className="text-xl font-semibold">{children}</dd>
      <dd className="text-xs text-muted">{note}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel grid min-w-0 gap-3 p-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-muted">
            {head.map((h, i) => <th key={h} scope="col" className={`py-2 pr-3 font-semibold ${i === 0 ? '' : 'text-right'}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              {r.map((cell, j) => <td key={j} className={`py-2 pr-3 ${j === 0 ? '' : 'num text-right'}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
