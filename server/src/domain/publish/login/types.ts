// What a platform must offer so its accounts can be connected through its own sign-in page. One per platform, beside its connector.
import type { Platform } from '../capabilities.ts';
import type { ChannelSecret } from '../channel-secrets.ts';

export const PROVIDERS = ['tiktok', 'linkedin', 'youtube', 'x', 'threads'] as const;
export type ProviderId = (typeof PROVIDERS)[number];

/** An account a login may post to, with the login itself. */
export type Account = { platform: Platform; externalId: string; name: string; link: string | null; secret: ChannelSecret; /** When the login ends for good (ISO), on a platform that gives no way to renew it. */ endsAt?: string };

export interface Provider {
  id: ProviderId;
  /** The platform's name on screen and in messages. */
  name: string;
  /** The settings it needs besides PUBLIC_URL and SECRETS_KEY: name to value, undefined when unset. */
  settings(): Record<string, string | undefined>;
  /** The platform registers redirect addresses that end in a slash only. */
  trailingSlash?: boolean;
  /** The platform's consent page. `challenge` is the S256 PKCE challenge, for a platform that takes one. */
  authorizeUrl(i: { redirectUri: string; state: string; challenge: string }): string;
  /** The code from the redirect as the accounts it may post to. `verifier` answers the PKCE challenge. */
  accounts(i: { code: string; redirectUri: string; verifier: string }): Promise<Account[]>;
  /** A new login from the old one. Absent when the platform offers none: the account is then connected again by hand. */
  refresh?(old: ChannelSecret): Promise<ChannelSecret>;
  /** Ends the login at the platform when its account is disconnected. Absent when the platform documents no way: the person ends it in its own settings. */
  revoke?(secret: ChannelSecret): Promise<void>;
}
