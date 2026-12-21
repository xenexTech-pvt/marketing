// Module 2, Research.
export { routes } from './routes.ts';
export { addTarget, listTargets, removeTarget, setTargetStatus, suggestTargets } from './targets.ts';
export { diffText } from './diff.ts';
export { listObservations, getProfile } from './observations.ts';
export { decideOpportunity, generateOpportunities, listOpportunities, restoreOpportunity, scanOpportunities } from './opportunities.ts';
export { approveBattlecard, buildBattlecard, generateBattlecard, getBattlecards } from './battlecard.ts';
export * from './watch/index.ts';
export * from './discovery/index.ts';
export { activityByCompetitor, changedSince, listTags, setTags } from './tags.ts';
