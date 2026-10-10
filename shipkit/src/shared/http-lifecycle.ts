// Request lifetime only; HTTP/TLS and per-call CA ownership remain in http-transport.
export type HttpFailureReason = 'invalid' | 'aborted' | 'deadline' | 'limit' | 'network';
export type HttpDelivery = 'not-delivered' | 'unknown';
export class TransportError extends Error {
  constructor(message: string, readonly reason: HttpFailureReason = 'network', readonly delivery: HttpDelivery = 'unknown') {
    super(message); this.name = 'TransportError';
  }
}
export class HttpLifecycle {
  private readonly controller = new AbortController();
  private timer?: NodeJS.Timeout;
  private failure?: TransportError;
  private delivery: HttpDelivery = 'not-delivered';
  private readonly externalAbort = () => this.abort('aborted', 'request aborted');
  constructor(private readonly deadline?: number, private readonly external?: AbortSignal) {
    if (deadline !== undefined && (!Number.isSafeInteger(deadline) || deadline <= 0)) {
      throw new TransportError('invalid request deadline', 'invalid', 'not-delivered');
    }
    external?.addEventListener('abort', this.externalAbort, { once: true });
    if (external?.aborted) this.externalAbort();
    this.arm();
  }
  get signal(): AbortSignal { return this.controller.signal; }
  dispatched(): void { this.delivery = 'unknown'; }
  error(reason: HttpFailureReason, message: string): TransportError { return new TransportError(message, reason, this.delivery); }
  check(): void {
    if (!this.failure && this.deadline !== undefined && Date.now() >= this.deadline) this.abort('deadline', 'request deadline exceeded');
    if (this.failure) throw this.failure;
  }
  /** Bounded local file work may finish after cancellation; it must not start an HTTP request. */
  async wait<T>(work: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown, value?: T) => {
        if (settled) return;
        settled = true; this.signal.removeEventListener('abort', aborted);
        if (error) reject(error); else resolve(value!);
      };
      const aborted = () => finish(this.failure);
      this.signal.addEventListener('abort', aborted, { once: true });
      work.then(value => { try { this.check(); finish(undefined, value); } catch (error) { finish(error); } }, error => finish(error));
      if (this.signal.aborted) aborted();
      else { try { this.check(); } catch (error) { finish(error); } }
    });
  }
  dispose(): void { clearTimeout(this.timer); this.external?.removeEventListener('abort', this.externalAbort); }
  private abort(reason: HttpFailureReason, message: string): void {
    if (this.failure) return;
    this.failure = this.error(reason, message); this.controller.abort(this.failure);
  }
  private arm(): void {
    if (this.deadline === undefined || this.failure) return;
    const remaining = this.deadline - Date.now();
    if (remaining <= 0) { this.abort('deadline', 'request deadline exceeded'); return; }
    this.timer = setTimeout(() => { this.arm(); }, Math.min(remaining, 2147483647));
  }
}
