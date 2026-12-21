import { aiRoleKeys } from '../../db/schema/roles.ts';

export type AiRoleKey = (typeof aiRoleKeys)[number];

export type RoleDef = {
  key: AiRoleKey;
  name: string;
  purpose: string;
  excludes: string;
  allowedActions: string[];
  /** The cost_events run types (prefixes) whose calls this role makes. The one place a call is tied to a role. */
  runTypes: string[];
  kind: 'text' | 'image';
};

/** The roles the product uses, named as the mockup's AI roles screen names them. */
export const ROLES: RoleDef[] = [
  {
    key: 'researcher', name: 'Researcher', kind: 'text',
    purpose: 'Reads the brand site and uploads, finds and watches competitors, and compares them side by side.',
    excludes: 'Publishing, approving facts, choosing the strategy',
    allowedActions: ['Read the brand’s pages and uploaded files', 'Run web and Maps searches', 'Propose facts, competitor profiles and observations for the owner to approve'],
    runTypes: ['brand_import', 'research_watch', 'research_discovery', 'research_brief', 'seo_topics', 'seo_geo', 'seo_brief'],
  },
  {
    key: 'strategist', name: 'Strategist', kind: 'text',
    purpose: 'Turns approved facts and opportunities into campaign briefs and a week plan.',
    excludes: 'Writing final copy, publishing, price changes',
    allowedActions: ['Read approved facts', 'Draft campaign briefs', 'Draft week plan items for the owner to approve'],
    runTypes: ['plan_week', 'plan_brief'],
  },
  {
    key: 'copywriter', name: 'Copywriter', kind: 'text',
    purpose: 'Drafts post copy from an approved plan item and the facts it may cite, and drafts fact entries for the Brand section.',
    excludes: 'Publishing, price changes, new claims',
    allowedActions: ['Read approved facts and the plan item', 'Save a draft version of the copy', 'Suggest a value for a brand field'],
    runTypes: ['studio_copy', 'studio_alt', 'studio_voice', 'studio_rewrite', 'knowledge_draft'],
  },
  {
    key: 'designer', name: 'Designer', kind: 'image',
    purpose: 'Makes pictures for slides when the owner asks for them.',
    excludes: 'Using a picture without the owner picking it, publishing',
    allowedActions: ['Generate pictures for one slide from the brand’s photo style', 'Store the pictures as candidates; the owner decides which become assets'],
    runTypes: ['studio_picture','shot_plan'],
  },
  {
    key: 'community_manager', name: 'Community manager', kind: 'text',
    purpose: 'Sorts comments and messages in the Inbox and drafts replies from approved facts for the owner to approve.',
    excludes: 'Sending a reply without approval',
    allowedActions: ['Classify comments and messages', 'Draft replies for the owner to approve'],
    runTypes: ['inbox_classify', 'inbox_reply'],
  },
  {
    key: 'analyst', name: 'Analyst', kind: 'text',
    purpose: 'Ranks the opportunities the research found and writes battlecards, each tied to its evidence.',
    excludes: 'Changing the plan, publishing',
    allowedActions: ['Read observations and approved facts', 'Rank opportunities with the evidence each rests on', 'Draft battlecards for the owner to approve'],
    runTypes: ['research_opportunities', 'research_battlecard', 'results_learn'],
  },
];

/** The role that makes calls of this run type, or undefined for a call no role covers (it is never switched off). */
export const roleOf = (runType: string): RoleDef | undefined =>
  ROLES.find((r) => r.runTypes.some((p) => runType === p || runType.startsWith(`${p}_`)));
