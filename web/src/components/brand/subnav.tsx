'use client';

import { ModuleTabs } from '@/components/app';

/** The screens of the Brand module. */
export const BrandNav = () => <ModuleTabs name="Brand" path="brand" tabs={[['', 'Brand book'], ['/setup', 'Setup'], ['/products', 'Products'], ['/audience', 'Audience'], ['/sources', 'Sources'], ['/review', 'Review'], ['/knowledge', 'Knowledge'], ['/visual', 'Visual identity']]} />;
