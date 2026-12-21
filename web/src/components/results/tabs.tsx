'use client';

import { ModuleTabs } from '@/components/app';

/** Posts and numbers, and what was learned from them. */
export const ResultsTabs = () => <ModuleTabs name="Results" path="results" tabs={[['', 'Overview'], ['/funnel', 'Funnel and revenue'], ['/experiments', 'Experiments'], ['/competitors', 'Competitors'], ['/cost', 'Cost'], ['/learn', 'Learn']]} />;
