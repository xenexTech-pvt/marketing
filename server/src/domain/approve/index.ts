// Module 5, Approve.
export { routes } from './routes.ts';
export { getSettings, setPaused, setSettings, type ApproveSettings } from './settings.ts';
// The gate: every module that publishes must call validApproval and publish nothing for a draft unless it returns an approval.
export { approve, validApproval } from './decisions.ts';
export type { Approval } from './state.ts';
export type { Destination } from './hash.ts';
export { queue } from './queue.ts';
// The gate for an inbox reply.
export { approveReply, validReplyApproval, replyHash, type ReplyTarget } from './reply.ts';
export { factUsage } from './usage.ts';
// The gate for an ad campaign: the creatives, audience, budget and dates of one revision.
export { approveAd, validAdApproval, adHash, type AdTarget } from './ad.ts';
// The gate for a journey's email template.
export { approveTemplate, validTemplateApproval, templateHash, type TemplateTarget } from './template.ts';
