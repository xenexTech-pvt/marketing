// The one list of module routers and workflows. Each router is mounted under /api and declares full
// paths after it: /brands/{brandId}/knowledge/… and /brands/{brandId}/research/…. Importing a workflow
// file registers its DBOS workflows, which must happen before launchWorkflows() in main.ts.
import { routes as knowledge } from './domain/knowledge/index.ts';
import { routes as plan } from './domain/plan/index.ts';
import { routes as studio } from './domain/studio/index.ts';
import { discoveryRoutes, routes as research } from './domain/research/index.ts';
import { routes as approve } from './domain/approve/index.ts';
import { routes as publish } from './domain/publish/index.ts';
import { routes as results } from './domain/results/index.ts';
import { routes as inbox } from './domain/inbox/index.ts';
import { routes as paid } from './domain/paid/index.ts';
import { routes as crm } from './domain/crm/index.ts';
import { routes as seo } from './domain/seo/index.ts';
import { routes as home } from './domain/home/index.ts';
import { routes as settings } from './domain/settings/index.ts';
import { routes as roles } from './domain/roles/index.ts';
import { routes as journeys } from './domain/journeys/index.ts';
import { routes as people } from './domain/people/index.ts';
import { routes as runs } from './domain/runs/index.ts';
import './workflows/brand-import.ts';
import './workflows/plan-draft.ts';
import './workflows/research-watch.ts';
import './workflows/research-discovery.ts';
import './workflows/studio-run.ts';
import './workflows/publish-run.ts';
import './workflows/results-ingest.ts';
import './workflows/inbox-sync.ts';
import './workflows/journey-run.ts';
import './workflows/seo-audit.ts';

export const moduleRoutes = [knowledge, research, discoveryRoutes, plan, studio, approve, publish, inbox, paid, crm, results, seo, home, settings, roles, runs, people, journeys];
