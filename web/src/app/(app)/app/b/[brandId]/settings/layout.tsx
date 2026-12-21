import { Suspense } from 'react';
import { SettingsTabs } from '@/components/settings/tabs';

// The screens read the brand from the URL on the client, so they render behind Suspense.
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <SettingsTabs />
      {children}
    </Suspense>
  );
}
