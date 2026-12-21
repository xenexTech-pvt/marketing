'use client';

import { ModuleTabs } from '@/components/app';

/** Overview, Opportunities, Find competitors and Research briefs; competitor pages are reached from the overview and keep Overview current. */
export const ResearchTabs = () => <ModuleTabs name="Research" path="research" tabs={[['', 'Overview'], ['/opportunities', 'Opportunities'], ['/discover', 'Find competitors'], ['/briefs', 'Research briefs']]} />;
