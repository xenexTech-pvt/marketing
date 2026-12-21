import type { Metadata } from 'next';
import { KnowledgeScreen } from '@/components/brand/knowledge';

export const metadata: Metadata = { title: 'Brand knowledge' };

export default function KnowledgePage() {
  return <KnowledgeScreen />;
}
