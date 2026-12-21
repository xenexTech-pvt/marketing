'use client';

import { ModuleTabs } from '@/components/app';

export const PlanTabs = () => <ModuleTabs name="Plan" path="plan" tabs={[['', 'Overview'], ['/calendar', 'Calendar'], ['/strategy', 'Strategy'], ['/campaigns', 'Campaigns'], ['/settings', 'Settings']]} />;
