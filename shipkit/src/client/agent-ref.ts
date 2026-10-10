import path from 'node:path';
import type { AgentRole } from '../shared/types.js';
import { parseRegistrationIdentifier } from '../shared/registration-validation.js';
import { invalidRequest } from './transport-error.js';

export interface DirectConnection { readonly url: string; readonly token: string; readonly caFile?: string }
/** Credentials are instance-private, never enumerable ref properties. */
export class DirectRef {
  readonly kind = 'direct' as const;
  readonly #connection: Readonly<DirectConnection>;
  constructor(input: DirectConnection) {
    try {
      const { url: rawUrl, token, caFile } = input;
      if (typeof rawUrl !== 'string') invalidRequest();
      const url = new URL(rawUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
        || /[\s\x00-\x1f\x7f]/.test(rawUrl) || typeof token !== 'string' || !token
        || /[\x00-\x1f\x7f]/.test(token) || token.length > 16384
        || (caFile !== undefined && (!path.isAbsolute(caFile) || url.protocol !== 'https:'))) invalidRequest();
      this.#connection = Object.freeze({ url: url.href.replace(/\/+$/, ''), token,
        ...(caFile !== undefined ? { caFile } : {}) });
      Object.freeze(this);
    } catch { invalidRequest(); }
  }
  /** Explicit adapter seam; no process-global credential registry. */
  withConnection<T>(use: (connection: Readonly<DirectConnection>) => T): T { return use(this.#connection); }
}
export interface RegisteredRef {
  readonly kind: 'registered'; readonly agentId: string; readonly incarnation: string;
  readonly trustRevision: number; readonly approvedRole: AgentRole; readonly bindingRevision?: number;
}
export type AgentRef = DirectRef | RegisteredRef;
export function registeredRef(input: Omit<RegisteredRef, 'kind'>): RegisteredRef {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) invalidRequest();
    const prototype = Object.getPrototypeOf(input);
    const required = ['agentId', 'incarnation', 'trustRevision', 'approvedRole'];
    if ((prototype !== Object.prototype && prototype !== null) || required.some(key => !Object.hasOwn(input, key))
      || Reflect.ownKeys(input).some(key => typeof key !== 'string' || ![...required, 'bindingRevision'].includes(key))) invalidRequest();
    const snapshot = { agentId: input.agentId, incarnation: input.incarnation, trustRevision: input.trustRevision,
      approvedRole: input.approvedRole, ...(Object.hasOwn(input, 'bindingRevision') ? { bindingRevision: input.bindingRevision } : {}) };
    if (!['builder', 'runtime', 'both'].includes(snapshot.approvedRole) || !Number.isSafeInteger(snapshot.trustRevision) || snapshot.trustRevision < 1
      || (snapshot.bindingRevision !== undefined && (!Number.isSafeInteger(snapshot.bindingRevision) || snapshot.bindingRevision < 1))
      || typeof snapshot.agentId !== 'string' || snapshot.agentId.length !== 36
      || typeof snapshot.incarnation !== 'string' || snapshot.incarnation.length !== 36) invalidRequest();
    parseRegistrationIdentifier(snapshot.agentId); parseRegistrationIdentifier(snapshot.incarnation);
    return Object.freeze({ kind: 'registered', ...snapshot });
  } catch { return invalidRequest(); }
}
