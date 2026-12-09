import { config } from '../../../config.ts';
import { HttpError } from '../../../http/errors.ts';

export class MetaUnavailable extends HttpError {
  constructor() {
    super(503, 'meta_unavailable', 'Meta is not set up on this server: set META_APP_ID, META_APP_SECRET, META_CONFIG_ID, PUBLIC_URL and SECRETS_KEY');
  }
}

/** Throws MetaUnavailable (503) unless all five Meta settings are present. */
export function metaReady(): void {
  const { META_APP_ID, META_APP_SECRET, META_CONFIG_ID, PUBLIC_URL, SECRETS_KEY } = config;
  if (!META_APP_ID || !META_APP_SECRET || !META_CONFIG_ID || !PUBLIC_URL || !SECRETS_KEY) throw new MetaUnavailable();
}
