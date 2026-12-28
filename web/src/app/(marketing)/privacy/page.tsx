import type { Metadata } from 'next';
import { CONTACT, LegalPage } from '@/components/legal';

export const metadata: Metadata = {
  title: 'Privacy policy · Prachaar',
  description: 'What Prachaar collects, why, who it is shared with, how long it is kept, and how to have it deleted.',
};

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        Prachaar is a marketing tool made by <strong>Xenex Tech Education Pvt. Ltd.</strong> (&ldquo;Xenextech&rdquo;, &ldquo;we&rdquo;), <a href="https://xenextech.com">xenextech.com</a>, a company
        registered in Nepal with its registered office at Traffic Chowk, Butwal-6, Rupandehi 32907. Brands use it to plan, write, approve and publish their marketing.
        This page says what we collect, why, who we share it with, how long we keep it and how to have it deleted. Questions go to{' '}
        <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>

      <h2>Who this covers</h2>
      <ul>
        <li><strong>People who use Prachaar:</strong> the owners and staff of a brand who sign in.</li>
        <li><strong>People a brand deals with:</strong> people who comment on or message a brand&apos;s Facebook Page or Instagram account, and contacts a brand adds to Prachaar as leads.</li>
        <li><strong>Visitors to this website</strong> and people who apply for the pilot.</li>
      </ul>

      <h2>What we collect</h2>
      <h3>When you use Prachaar</h3>
      <ul>
        <li>Your name and email address, and your password stored only as a one-way hash. If you sign in with Google, we receive your name and email address from Google.</li>
        <li>Your sessions: when you signed in, and the IP address and browser that did it, so you can see and end your sessions.</li>
        <li>What you do in Prachaar: the brand facts, plans, drafts, files, approvals and settings you create, and a record of who did what and when.</li>
      </ul>
      <h3>When a brand connects Facebook or Instagram</h3>
      <ul>
        <li>An access token for each Page and Instagram account the brand chooses, stored encrypted. We use it only to do what the brand asks: publish its approved posts, read comments and messages on its own Page and account, reply when the brand approves a reply, and read the numbers of its own posts.</li>
        <li>Comments and messages on the brand&apos;s Page and account: the sender&apos;s name as Facebook or Instagram shows it, the text and the time.</li>
        <li>The reach, engagement and other numbers of the brand&apos;s own posts.</li>
      </ul>
      <p>We do not read anyone&apos;s personal Facebook profile, friends or posts on other Pages, and we do not sell or rent Facebook or Instagram data.</p>
      <h3>When a brand connects TikTok, LinkedIn, YouTube, X or Threads</h3>
      <ul>
        <li>The account&apos;s name, link and id, and the login the platform gives us for it, stored encrypted. We use it only to publish the posts a person at the brand approved, and to check that a post went out.</li>
        <li>We do not read messages, followers or anyone else&apos;s posts on these platforms, and we do not sell or rent their data or use it for advertising.</li>
      </ul>
      <p>
        For YouTube, Prachaar uses the YouTube API Services: by connecting a channel you also agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, and the{' '}
        <a href="https://policies.google.com/privacy">Google Privacy Policy</a> applies. We read the channel&apos;s name and the status of the videos we uploaded for it. Our use of information received from
        Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including its Limited Use requirements.
      </p>
      <h3>Contacts a brand adds</h3>
      <p>
        A brand can add leads to Prachaar by hand, from a CSV file or from a comment that asked to buy. For each we keep the name, email address and phone number the brand gives,
        their stage and notes, and a record of each consent they gave to be contacted (what for, when, how, and the proof). A brand can email a contact only while that contact&apos;s consent is on record,
        and every such email has an unsubscribe link.
      </p>
      <h3>On this website</h3>
      <p>If you apply for the pilot, the form opens your own email app and your application reaches us as an email, which we keep to reply. This website sets no advertising or tracking cookies.</p>

      <h2>Who we share it with</h2>
      <p>We share data only with the services Prachaar needs to work, and only what each needs:</p>
      <ul>
        <li><strong>Meta (Facebook and Instagram):</strong> the posts and replies a brand approves, sent to its own Page and account.</li>
        <li><strong>TikTok, LinkedIn, YouTube (Google), X and Threads (Meta):</strong> the posts a brand approves for its own account there, only once the brand has connected it.</li>
        <li><strong>AI model providers (DeepSeek for text, OpenAI for pictures):</strong> the brand&apos;s approved facts, briefs and drafts so they can write or picture a post; comment text so it can be sorted and a reply drafted. These providers are not given the brand&apos;s access tokens, contacts&apos; email addresses or phone numbers.</li>
        <li><strong>A web search provider:</strong> search queries about a brand&apos;s market and competitors, which contain no personal data.</li>
        <li><strong>Google:</strong> sign-in with Google, and our email sending (sign-in links, invitations, password resets and a brand&apos;s approved emails).</li>
        <li><strong>Our hosting provider</strong>, whose server in a data centre stores the database and files.</li>
      </ul>
      <p>We may also disclose data when the law requires it. We never sell personal data.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Account data: while the account is open. When an Owner removes a person, they lose access at once.</li>
        <li>A brand&apos;s data, including the data from its connected accounts and its contacts: while the brand uses Prachaar, then deleted within 30 days of the brand leaving, or of a deletion request. Data from LinkedIn is deleted within 10 days and data from YouTube within 7.</li>
        <li>The record of who approved and published what: kept as long as the brand&apos;s data, because it shows what went out under the brand&apos;s name.</li>
        <li>Daily backups of the database are kept for 14 days, then deleted.</li>
      </ul>

      <h2>How we protect it</h2>
      <p>
        Access tokens are encrypted. The website and app are served only over HTTPS. Each brand&apos;s data is kept apart from every other brand&apos;s, and people see only the brands their role gives them.
        Nothing is published without an approval by a person, and every approval and publication is recorded.
      </p>

      <h2>Your choices and rights</h2>
      <ul>
        <li>Ask us what we hold about you, or to correct it.</li>
        <li>Ask us to delete it: see <a href="/data-deletion">Delete your data</a>.</li>
        <li>Stop a brand&apos;s emails with the unsubscribe link in any of them.</li>
        <li>Disconnect an account at any time in Prachaar, under Posts, then Channels. For TikTok, LinkedIn, YouTube, X and Threads this deletes its login from Prachaar at once.</li>
        <li>
          Or remove Prachaar&apos;s access at the platform: in your Facebook, Instagram, TikTok, LinkedIn, X or Threads settings, and for YouTube on Google&apos;s{' '}
          <a href="https://security.google.com/settings/security/permissions">permissions page</a>.
        </li>
      </ul>
      <p>Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. We answer within 30 days.</p>

      <h2>Children</h2>
      <p>Prachaar is for businesses. It is not meant for children, and we do not knowingly collect children&apos;s data.</p>

      <h2>Changes</h2>
      <p>When we change this policy we update the date at the top. For a change that matters, we tell the people who use Prachaar before it applies.</p>
    </LegalPage>
  );
}
