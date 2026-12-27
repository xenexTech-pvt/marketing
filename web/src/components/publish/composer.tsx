'use client';

import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { Async, MutationError, PageHeader, useBrand, useBrandId, useRole, WriteScope } from '@/components/app';
import { NOTE_MIN } from '@/components/approve/lib';
import { refreshAssets } from '@/components/assets/data';
import { uploadFile } from '@/components/brand/data';
import { LANGUAGE_LABEL, useAssets, type DraftView } from '@/components/studio/lib';
import { AltField, Issues, MediaPicker, ownIssues, toBody, type OwnMedia } from '@/components/studio/own';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { label } from '@/lib/labels';
import { clockOf, dayKey, instantLabel, wallToIso, WEEKDAYS } from '@/lib/time';
import { JobBadge, STATE, useChannels, useJob, useSettings, type Job } from './lib';
import { PausedBanner } from './pause';

type Channel = Schemas['PublishChannel'];
type Text = { caption: string; hashtags: string; cta: string };
/** What pressing a button ended in, once there is nothing left to fill in. */
type Done = { kind: 'posted'; now: boolean; at: string; tz: string; jobs: Job[] } | { kind: 'sent'; draftId: string };

/** The licence kept with a file uploaded here: what the person agreed to by adding it, in words. */
const LICENCE = 'Own work, or used with permission (confirmed when uploaded)';
const UPLOAD_TYPES = 'image/png,image/jpeg,image/webp,video/mp4,video/quicktime,.png,.jpg,.jpeg,.webp,.mp4,.mov';
const uploadKey = (brandId: string) => ['own-upload', brandId];
const isVideo = (f: File) => /\.(mp4|mov)$/i.test(f.name);

/** One screen from files to every account: media, words, accounts, and now or later. */
export function NewPost() {
  const brandId = useBrandId()!;
  const media = useSearchParams().get('media') ?? '';
  const channels = useChannels(brandId);
  const [round, setRound] = useState(0);
  return (
    <>
      <PageHeader title="Create a post" />
      <PausedBanner brandId={brandId} />
      <Async q={channels} what="accounts">
        {(list) => (
          <WriteScope need="editor">
            <Composer key={`${media}-${round}`} brandId={brandId} initial={round ? [] : media.split(',').filter(Boolean)} channels={list.filter((c) => c.status === 'connected')} onAgain={() => setRound(round + 1)} />
          </WriteScope>
        )}
      </Async>
    </>
  );
}

/** A caption as the draft editor's sentences, at most 1000 characters each, cut at a space so that joining them gives it back. */
export function captionParts(caption: string): string[] {
  const out: string[] = [];
  let rest = [...caption.trim()];
  while (rest.length > 1000) {
    const at = rest.lastIndexOf(' ', 1000);
    const cut = at > 0 ? at : 1000;
    out.push(rest.slice(0, cut).join(''));
    rest = rest.slice(at > 0 ? cut + 1 : cut);
  }
  return rest.length ? [...out, rest.join('')] : out;
}
const tagsOf = (s: string) => s.split(/[\s,]+/).map((h) => h.replace(/^#+/, '')).filter(Boolean);

function Composer({ brandId, initial, channels, onAgain }: { brandId: string; initial: string[]; channels: Channel[]; onAgain: () => void }) {
  const router = useRouter();
  const client = useQueryClient();
  const brand = useBrand(brandId).data;
  const tz = brand?.timezone ?? 'UTC';
  const assets = useAssets(brandId);
  const settings = useSettings(brandId).data;
  const direct = useDirect(brandId);
  const id = useId();

  const [media, setMedia] = useState<OwnMedia[]>(() => initial.map((assetId) => ({ assetId, alt: '' })));
  const [off, setOff] = useState<string[]>([]); // every connected account is ticked until it is unticked
  const [lang, setLang] = useState<string | null>(null);
  const [text, setText] = useState<Text>({ caption: '', hashtags: '', cta: '' });
  const [later, setLater] = useState(false);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [note, setNote] = useState<string | null>(null); // a string once the server asked for one
  const [risks, setRisks] = useState<string[]>([]); // why it asked
  const [tried, setTried] = useState(false);
  const [blocked, setBlocked] = useState<DraftView['findings']>([]);
  const [done, setDone] = useState<Done | null>(null);
  /** The draft this form was saved as, so pressing again after a refusal edits it instead of making another. */
  const saved = useRef<{ id: string; version: number; body: string; ready: boolean } | null>(null);
  const [locked, setLocked] = useState(false);

  const language = lang ?? brand?.defaultLanguage ?? 'en';
  const picked = channels.filter((c) => !off.includes(c.id));
  const platforms = [...new Set(picked.map((c) => c.platform))];
  // What a draft cannot be saved without, then what a post also needs.
  const draftIssues = [
    ...(channels.length && !picked.length ? ['Tick at least one account.'] : []),
    ...(!media.length ? ['Add a photo or a video.'] : ownIssues(media, platforms.length ? platforms : ['facebook'], assets.data ?? [])),
  ];
  const issues = [
    ...draftIssues,
    ...(!text.caption.trim() ? ['Write a caption.'] : []),
    ...(later && (!date || !time) ? ['Choose the day and time.'] : []),
  ];

  /** Saves the form as a draft: made once, then edited only when something changed. */
  async function save(): Promise<DraftView | null> {
    const bodyMedia = toBody(media, assets.data ?? []);
    const copy = { language, hashtags: tagsOf(text.hashtags), cta: text.cta.trim() };
    const body = JSON.stringify([bodyMedia, platforms, copy, text.caption.trim()]);
    if (saved.current?.body === body) return saved.current.ready ? null : unwrap(api.GET('/api/brands/{brandId}/studio/drafts/{id}', { params: { path: { brandId, id: saved.current.id } } }));
    const v = saved.current
      ? await unwrap(api.PATCH('/api/brands/{brandId}/studio/drafts/{id}', {
          params: { path: { brandId, id: saved.current.id } },
          body: { media: bodyMedia, channels: platforms, copies: [{ ...copy, sentences: captionParts(text.caption).map((t) => ({ text: t, claim: false, factIds: [] })) }], baseVersion: saved.current.version },
        }))
      : await unwrap(api.POST('/api/brands/{brandId}/studio/drafts/own', { params: { path: { brandId } }, body: { media: bodyMedia, channels: platforms, copies: [{ ...copy, factIds: [], caption: text.caption.trim() }] } }));
    saved.current = { id: v.draft.id, version: v.draft.currentVersion, body, ready: false };
    setLocked(true);
    return v;
  }

  const refresh = () => Promise.all(['publish', 'studio', 'approve'].map((k) => client.invalidateQueries({ queryKey: [k, brandId] })));
  const keep = useMutation({ mutationFn: save, onSuccess: () => router.push(`/app/b/${brandId}/studio/drafts/${saved.current!.id}`), onSettled: refresh });
  const go = useMutation({
    onSettled: refresh,
    mutationFn: async () => {
      setBlocked([]);
      const v = await save();
      if (v) {
        const stops = v.findings.filter((f) => f.blocking);
        if (stops.length) return setBlocked(stops);
        await unwrap(api.POST('/api/brands/{brandId}/studio/drafts/{id}/ready', { params: { path: { brandId, id: v.draft.id } } }));
        saved.current!.ready = true;
      }
      const draftId = saved.current!.id;
      if (!direct.can) return setDone({ kind: 'sent', draftId });
      const { draft } = await unwrap(api.GET('/api/brands/{brandId}/approve/queue/{draftId}', { params: { path: { brandId, draftId } } }));
      if (!draft?.canApprove || !draft.payloadHash) throw new Error(draft?.cannotApproveReason ? `Not posted: ${draft.cannotApproveReason}.` : 'Not posted: the draft is not ready.');
      if (draft.noteRequired && (note ?? '').trim().length < NOTE_MIN) { setRisks(draft.riskReasons); return setNote(note ?? ''); }
      const r = await unwrap(api.POST('/api/brands/{brandId}/publish/post', {
        params: { path: { brandId } },
        body: { draftId, payloadHash: draft.payloadHash, channelIds: picked.map((c) => c.id), ...(later ? { scheduledAt: wallToIso(date, time, tz) } : {}), ...(draft.noteRequired ? { reviewNote: note!.trim() } : {}) },
      }));
      setDone({ kind: 'posted', now: !later, at: r.scheduledAt, tz: r.timezone, jobs: r.jobs });
    },
  });
  // A post sent while a file is still on its way would go out without it.
  const uploading = useIsMutating({ mutationKey: uploadKey(brandId) }) > 0;
  const busy = go.isPending || keep.isPending || uploading;

  if (done) return <Result brandId={brandId} done={done} onAgain={onAgain} />;
  const verb = !direct.can ? 'Send for approval' : later ? 'Schedule' : 'Post now';
  const pad = (h: number) => `${String(h).padStart(2, '0')}:00`;
  const pickLater = () => {
    setLater(true);
    if (!date) { const at = new Date(Date.now() + 3_600_000); setDate(dayKey(at, tz)); setTime(clockOf(at, tz)); }
  };
  return (
    <form
      aria-label="New post" className="grid max-w-xl gap-6"
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (!issues.length && !busy) go.mutate(); }}
    >
      <section aria-label="Photo or video" className="grid gap-3">
        <Upload brandId={brandId} more={media.length > 0} onAdded={(assetId) => setMedia((m) => [...m, { assetId, alt: '' }])} />
        <MediaPicker simple brandId={brandId} value={media} onChange={setMedia} />
      </section>

      <div className="field">
        <label className="label text-base" htmlFor={`${id}-c`}>Caption</label>
        <textarea id={`${id}-c`} className="input h-auto py-2.5" rows={4} placeholder="Write something…" lang={language} value={text.caption} onChange={(e) => setText({ ...text, caption: e.target.value })} />
      </div>

      <fieldset>
        <legend className="label mb-1.5 text-base">Post to</legend>
        {channels.length ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {channels.map((c) => (
              <label key={c.id} className="panel flex cursor-pointer items-center gap-3 p-3.5 has-checked:border-brand">
                <input type="checkbox" className="size-5 shrink-0" checked={!off.includes(c.id)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== c.id) : [...off, c.id])} />
                <span className="grid min-w-0"><span className="font-medium">{label(c.platform)}<span className="sr-only"> · </span></span><span className="text-sm break-words text-muted">{c.accountName}{c.mode === 'manual' ? ' · you post it by hand' : ''}</span></span>
              </label>
            ))}
          </div>
        ) : <p>No account is connected yet. <Link className="underline" href={`/app/b/${brandId}/publish/channels`}>Connect one</Link>.</p>}
      </fieldset>

      {direct.can && later ? (
        <fieldset className="grid gap-3">
          <legend className="sr-only">When</legend>
          <div className="grid grid-cols-2 gap-3">
            <div className="field"><label className="label" htmlFor={`${id}-d`}>Day</label><input id={`${id}-d`} type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="field"><label className="label" htmlFor={`${id}-i`}>Time</label><input id={`${id}-i`} type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} /></div>
          </div>
          {settings ? (
            <p className="text-sm text-muted">
              {tz} time, between {pad(settings.windowStart)} and {pad(settings.windowEnd)}{settings.quietDays.length ? `, never on ${settings.quietDays.map((d) => WEEKDAYS[d]).join(' or ')}` : ''}{settings.minSpacingMinutes ? `, at least ${settings.minSpacingMinutes} minutes apart` : ''}. <Link className="underline" href={`/app/b/${brandId}/publish/settings`}>Change</Link>
            </p>
          ) : null}
        </fieldset>
      ) : null}

      <details>
        <summary className="cursor-pointer font-medium">More options</summary>
        <div className="panel mt-3 grid gap-4 p-4">
          {brand && brand.languages.length > 1 ? (
            <div className="field max-w-xs">
              <label className="label" htmlFor={`${id}-l`}>Language</label>
              <select id={`${id}-l`} className="input" value={language} disabled={locked} onChange={(e) => setLang(e.target.value)}>{brand.languages.map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l] ?? l}</option>)}</select>
            </div>
          ) : null}
          <div className="field"><label className="label" htmlFor={`${id}-a`}>Call to action (optional)</label><input id={`${id}-a`} className="input" lang={language} placeholder="Visit the shop" value={text.cta} onChange={(e) => setText({ ...text, cta: e.target.value })} /></div>
          <div className="field"><label className="label" htmlFor={`${id}-h`}>Hashtags (optional)</label><input id={`${id}-h`} className="input" lang={language} placeholder="nepal handmade" value={text.hashtags} onChange={(e) => setText({ ...text, hashtags: e.target.value })} /></div>
          {media.map((m) => {
            const a = assets.data?.find((x) => x.id === m.assetId);
            return a && a.kind !== 'video' ? <AltField key={m.assetId} media={m} name={a.name} onAlt={(alt) => setMedia(media.map((x) => (x.assetId === m.assetId ? { ...x, alt } : x)))} /> : null;
          })}
          <button type="button" className="btn btn-secondary justify-self-start" disabled={busy || !brand || draftIssues.length > 0 || !picked.length} onClick={() => keep.mutate()}>{keep.isPending ? 'Saving…' : 'Save draft'}</button>
        </div>
      </details>
      {direct.note}
      {note !== null ? (
        <div className="field">
          <label className="label" htmlFor={`${id}-n`}>Review note (required, at least {NOTE_MIN} characters)</label>
          <textarea id={`${id}-n`} autoFocus className="input h-auto min-h-20 py-2" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="hint">This post needs extra care{risks.length ? ` (${risks.join('; ')})` : ''}. Say why it is fine to publish, then press the button again.</p>
        </div>
      ) : null}
      {tried ? <Issues issues={issues} /> : null}
      {blocked.length ? (
        <div role="alert" className="grid gap-1 text-sm text-danger">
          <p className="font-semibold">Not posted. It is saved as a draft; fix this first:</p>
          <ul className="list-disc pl-5">{blocked.map((f, i) => <li key={i} className="break-words">{f.message}</li>)}</ul>
        </div>
      ) : null}
      <MutationError error={go.error ?? keep.error} />
      <div className="grid gap-2">
        <button type="submit" className="btn btn-primary h-14 text-lg" disabled={busy || !brand || !direct.loaded || !channels.length}>{uploading ? 'Uploading…' : go.isPending ? 'Working…' : verb}</button>
        {direct.can ? <button type="button" className="btn btn-quiet h-11" disabled={busy} onClick={() => (later ? setLater(false) : pickLater())}>{later ? 'Post now instead' : 'Post later'}</button> : null}
      </div>
    </form>
  );
}

/** Whether this person's own press may post: an Owner or an Approver, once the brand lets them approve their own work. Everyone else sends it for approval. */
function useDirect(brandId: string) {
  const role = useRole(brandId);
  const client = useQueryClient();
  const key = ['approve', brandId, 'settings'];
  const q = useQuery({ queryKey: key, queryFn: () => unwrap(api.GET('/api/brands/{brandId}/approve/settings', { params: { path: { brandId } } })) });
  const allow = useMutation({
    mutationFn: () => unwrap(api.PUT('/api/brands/{brandId}/approve/settings', { params: { path: { brandId } }, body: { maxAgeDays: q.data!.maxAgeDays, approvers: q.data!.approvers, ownerSelfApprove: true } })),
    onSuccess: (s) => client.setQueryData(key, s),
  });
  const can = (role === 'owner' && !!q.data?.ownerSelfApprove) || ((role === 'owner' || role === 'approver') && !!q.data?.approverSelfApprove);
  const loaded = !!role && !!q.data;
  const note = q.error ? <MutationError error={q.error} /> : !loaded || can ? null : (
    <div className="panel flex flex-wrap items-center gap-3 p-4">
      <p className="min-w-0 flex-1 basis-72 text-sm">
        {role === 'owner' ? 'Someone else must approve this post. Work alone? You can let Owners post without that.' : 'Someone else approves this, then it goes out.'}
      </p>
      {role === 'owner' ? <button type="button" className="btn btn-secondary" disabled={allow.isPending} onClick={() => allow.mutate()}>Let Owners post their own work</button> : null}
      <MutationError error={allow.error} />
    </div>
  );
  return { can, loaded, note };
}

/** Uploads files straight into the library and into the post. Adding a file, with the line beside it, is the licence record every posted file needs. */
function Upload({ brandId, more, onAdded }: { brandId: string; more: boolean; onAdded: (assetId: string) => void }) {
  const id = useId();
  const client = useQueryClient();
  const [pct, setPct] = useState(0);
  const up = useMutation({
    mutationKey: uploadKey(brandId),
    mutationFn: async (files: File[]) => {
      for (const f of files) {
        const max = isVideo(f) ? 300 : 25;
        if (f.size > max * 1024 * 1024) throw new Error(`${f.name} is larger than ${max} MB.`);
        setPct(0);
        const source = await uploadFile(brandId, f, setPct);
        const a = await unwrap(api.POST('/api/brands/{brandId}/knowledge/assets', {
          params: { path: { brandId } }, body: { sourceId: source.id, kind: isVideo(f) ? 'video' : 'photo', name: f.name.replace(/\.[^.]+$/, ''), folder: null, tags: [], rights: { licence: LICENCE } },
        }));
        await refreshAssets(client, brandId);
        onAdded(a.id);
      }
    },
  });
  return (
    <div className="grid gap-2">
      <label className={`relative flex cursor-pointer items-center justify-center gap-3 rounded-lg border-2 border-dashed border-line-strong bg-panel px-4 text-center font-semibold hover:border-brand has-focus-visible:border-brand has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand has-disabled:cursor-wait has-disabled:opacity-60 ${more ? 'min-h-14' : 'min-h-36 text-lg'}`}>
        <ImagePlus className="size-6 text-brand" strokeWidth={1.75} aria-hidden />
        {up.isPending ? 'Uploading…' : more ? 'Add another photo' : 'Add a photo or video'}
        <input type="file" multiple accept={UPLOAD_TYPES} className="absolute inset-0 cursor-pointer opacity-0" disabled={up.isPending} aria-describedby={`${id}-h`} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) up.mutate(files); }} />
      </label>
      <p id={`${id}-h`} className="hint">Only add files you own or may post.</p>
      {up.isPending ? <div role="progressbar" aria-label="Uploading" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-1 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div> : null}
      <MutationError error={up.error} />
    </div>
  );
}

function Result({ brandId, done, onAgain }: { brandId: string; done: Done; onAgain: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const base = `/app/b/${brandId}`;
  return (
    <section aria-labelledby="done-h" className="panel grid max-w-3xl gap-4 p-5">
      <div className="grid gap-1">
        <h2 id="done-h" ref={heading} tabIndex={-1} className="text-lg font-semibold">{done.kind === 'sent' ? 'Sent for approval' : done.now ? 'Posting now' : `Scheduled for ${instantLabel(done.at, done.tz)}`}</h2>
        <p className="text-sm text-muted">{done.kind === 'sent' ? 'An Approver picks the accounts and the time, then it goes out.' : done.now ? 'Each account is sent within a minute or two. This updates on its own.' : 'You can move or cancel each one in Posts until then.'}</p>
      </div>
      {done.kind === 'posted' ? <ul aria-label="Accounts" className="grid gap-2">{done.jobs.map((j) => <Live key={j.id} brandId={brandId} job={j} poll={done.now} />)}</ul> : null}
      <div className="flex flex-wrap gap-2">
        {done.kind === 'sent' ? <Link className="btn btn-primary" href={`${base}/approve/${done.draftId}`}>Open in Approve</Link> : <Link className="btn btn-primary" href={`${base}/publish`}>See your posts</Link>}
        <button type="button" className="btn btn-secondary" onClick={onAgain}>Create another</button>
      </div>
    </section>
  );
}

/** One account's outcome, followed until it settles. */
function Live({ brandId, job, poll }: { brandId: string; job: Job; poll: boolean }) {
  const j = useJob(brandId, job.id, poll).data?.job ?? job;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line p-3">
      <span className="min-w-0 flex-1 font-medium break-words">{j.channel ? `${label(j.channel.platform)} · ${j.channel.accountName}` : 'Removed account'}</span>
      <JobBadge state={j.state} />
      {j.externalUrl ? <a className="text-sm underline" href={j.externalUrl} target="_blank" rel="noreferrer">Open the post</a> : <Link className="text-sm underline" href={`/app/b/${brandId}/publish/jobs/${j.id}`}>Details</Link>}
      {['blocked', 'failed', 'unknown', 'awaiting_manual'].includes(j.state) ? <p className="basis-full text-sm break-words text-muted">{j.error ?? STATE[j.state].next}</p> : null}
    </li>
  );
}
