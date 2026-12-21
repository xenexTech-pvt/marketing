'use client';

import { useBrandId } from '@/components/app';
import { ProductsScreen } from './products';

export const ProductsRoute = () => <ProductsScreen brandId={useBrandId()!} />;
