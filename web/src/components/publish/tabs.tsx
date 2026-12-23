'use client';

import { usePathname } from 'next/navigation';
import { ModuleTabs } from '@/components/app';

/** Overview, Calendar, Channels and Settings; a job page keeps Overview current. The New post form has none: it does one thing. */
export function PublishTabs() {
  if (usePathname().endsWith('/publish/new')) return null;
  return <ModuleTabs name="Publish" path="publish" tabs={[['', 'Overview'], ['/calendar', 'Calendar'], ['/channels', 'Channels'], ['/settings', 'Settings']]} />;
}
