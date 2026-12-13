/** A model or image call that could not return a usable answer. `retryable` says whether trying again can help. */
export class AiError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'AiError';
    this.retryable = retryable;
  }
}
