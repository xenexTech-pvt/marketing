'use client';

import { useBrandId } from '@/components/app';
import { SegmentsScreen } from './segments';

export const AudienceRoute = () => <SegmentsScreen brandId={useBrandId()!} />;
