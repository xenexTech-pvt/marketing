// Module: Paid media. Ad campaign plans with spend limits an Owner sets, approval of the exact plan before launch, and results (spend, clicks, cost per lead).
// No ad platform is connected in this build: nothing here spends money from code. Results reads the spend through paidSummary.
export { routes } from './routes.ts';
export { paidSummary } from './results.ts';
export { FakeAdsConnector, AdsConnectorError, testConnector, type AdsConnector } from './connector.ts';
export { testReads, type CreativeDraft, type Reads } from './reads.ts';
