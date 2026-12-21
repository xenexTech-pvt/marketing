// Module: CRM. Contacts and leads with where they came from, a stage, an owner, a consent record per channel and a score with its
// reasons. Personal data (email, phone) stays out of logs and audit rows; export is Owner only.
export { routes } from './routes.ts';
export { hasConsent, leadsSummary } from './contacts.ts';
export { crmContactsSource as crmContacts } from './journeys.ts';
