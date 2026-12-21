import type { Metadata } from 'next';
import { ProductsRoute } from '@/components/brand/products-route';

export const metadata: Metadata = { title: 'Products and prices' };

export default function ProductsPage() {
  return <ProductsRoute />;
}
