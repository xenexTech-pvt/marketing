'use client';

import { ModuleTabs } from '@/components/app';

export const SettingsTabs = () => <ModuleTabs name="AI setup" path="settings" tabs={[['', 'Models'], ['/integrations', 'Integrations']]} />;
