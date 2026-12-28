import type { Metadata } from 'next';
import { CONTACT, LegalPage } from '@/components/legal';

export const metadata: Metadata = {
  title: 'Delete your data · Prachaar',
  description: 'How to remove Prachaar’s access to Facebook and Instagram and have your data deleted.',
};

export default function DataDeletion() {
  return (
    <LegalPage title="Delete your data">
      <p>
        You can have the data Prachaar holds about you deleted at any time. What we hold is described in our{' '}
        <a href="/privacy">privacy policy</a>.
      </p>

      <h2>1. Remove Prachaar&apos;s access to Facebook and Instagram</h2>
      <p>This stops Prachaar from reading or posting anything more, straight away.</p>
      <ol>
        <li>On Facebook, open <strong>Settings and privacy</strong>, then <strong>Settings</strong>.</li>
        <li>Open <strong>Business integrations</strong> (on some accounts: <strong>Apps and websites</strong>).</li>
        <li>Find <strong>Prachaar</strong>, select it and choose <strong>Remove</strong>.</li>
      </ol>
      <p>Removing it also removes its access to the Instagram accounts connected through that Facebook login.</p>

      <p>
        TikTok, LinkedIn, YouTube, X and Threads: in Prachaar, open <strong>Posts</strong>, then <strong>Channels</strong>, and choose <strong>Disconnect</strong> beside the account. Its login is deleted from
        Prachaar at once. You can also remove Prachaar in the platform&apos;s own settings; for YouTube, on Google&apos;s{' '}
        <a href="https://security.google.com/settings/security/permissions">permissions page</a>.
      </p>

      <h2>2. Ask us to delete your data</h2>
      <p>
        Email <a href={`mailto:${CONTACT}?subject=Delete%20my%20data`}>{CONTACT}</a> with the subject <strong>Delete my data</strong>. Tell us:
      </p>
      <ul>
        <li>the email address you use with Prachaar, or the name of your Facebook Page or Instagram account;</li>
        <li>if you are not a Prachaar user (for example, you commented on a brand&apos;s Page, or a brand added you as a contact), which brand it was and the name, email address or phone number it may hold.</li>
      </ul>
      <p>
        We reply within 7 days, may ask you to confirm the request comes from you, and delete the data within 30 days (data from LinkedIn within 10 days, and from YouTube within 7). That covers your account, the access tokens, the
        data we stored from your connected accounts (posts, comments, messages and their numbers) and contact records. We then write to tell you it is done, with a reference for the request.
      </p>

      <h2>What we may keep</h2>
      <p>
        If a brand published a post or a reply you wrote or approved, we may keep the record of that approval while the brand stays with Prachaar, because it shows what went out under the brand&apos;s name.
        We keep no more of it than that record, and we keep data the law requires us to keep only for as long as it requires. Daily backups are deleted after 14 days.
      </p>
      <p>Posts already published on Facebook or Instagram stay there until the Page or account deletes them; we cannot delete them for you.</p>
    </LegalPage>
  );
}
