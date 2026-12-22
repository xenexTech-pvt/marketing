import type { Metadata } from 'next';
import { NewPost } from '@/components/publish/composer';

export const metadata: Metadata = { title: 'New post' };

export default function NewPostPage() {
  return <NewPost />;
}
