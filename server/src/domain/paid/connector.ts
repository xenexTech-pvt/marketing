// The ad platform, as Paid sees it. No real platform is connected in this build: `connectorFor` answers null, the screen says
// "not connected", and a launch is only recorded by hand with the platform's own campaign id. Nothing in the app spends money by itself.
// A real connector is one file implementing AdsConnector; the fake below is what tests use.
export type AdLaunchSpec = {
  campaignId: string; revision: number; name: string; objective: string; dailyBudgetNpr: number; totalBudgetNpr: number; startsOn: string; endsOn: string;
  audience: unknown; creatives: { draftId: string; version: number }[];
};
export type AdDayResult = { day: string; spendNpr: number; impressions: number | null; clicks: number | null; leads: number | null; conversions: number | null };

export class AdsConnectorError extends Error {
  readonly kind: 'auth' | 'rejected' | 'timeout' | 'unsupported';
  constructor(kind: AdsConnectorError['kind'], message: string = kind) {
    super(message);
    this.kind = kind;
  }
}

export interface AdsConnector {
  readonly id: string;
  /** Creates the campaign on the platform with the approved budget and dates. The key makes a repeat the same campaign, never a second one. */
  launch(spec: AdLaunchSpec, idempotencyKey: string): Promise<{ platformCampaignId: string }>;
  pause(platformCampaignId: string): Promise<void>;
  resume(platformCampaignId: string): Promise<void>;
  /** The campaign's daily numbers from `since` (YYYY-MM-DD). A number the platform does not report is null. */
  fetchResults(platformCampaignId: string, since: string): Promise<AdDayResult[]>;
}

/** A connector for tests: it records what it was asked and answers what it was given. It spends nothing. */
export class FakeAdsConnector implements AdsConnector {
  readonly id = 'fake';
  launched: { spec: AdLaunchSpec; key: string; platformCampaignId: string }[] = [];
  paused: string[] = [];
  resumed: string[] = [];
  results = new Map<string, AdDayResult[]>();
  failLaunch: AdsConnectorError | null = null;
  async launch(spec: AdLaunchSpec, key: string) {
    if (this.failLaunch) throw this.failLaunch;
    const seen = this.launched.find((l) => l.key === key);
    if (seen) return { platformCampaignId: seen.platformCampaignId };
    const platformCampaignId = `fake-${this.launched.length + 1}`;
    this.launched.push({ spec, key, platformCampaignId });
    return { platformCampaignId };
  }
  async pause(id: string) { this.paused.push(id); }
  async resume(id: string) { this.resumed.push(id); }
  async fetchResults(id: string, _since: string) { return this.results.get(id) ?? []; }
}

/** Tests set current. */
export const testConnector: { current?: AdsConnector } = {};

/** The brand's ad platform connection, or null: none exists yet outside tests. */
export async function connectorFor(_brandId: string): Promise<AdsConnector | null> {
  return testConnector.current ?? null;
}
