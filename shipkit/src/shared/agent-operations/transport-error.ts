export type AgentDelivery = 'definitely-not-delivered' | 'delivery-unknown' | 'rejected' | 'unavailable';
export type AgentTransportCode = 'INVALID_REQUEST' | 'UNSUPPORTED_REF' | 'REQUEST_ABORTED' | 'REQUEST_DEADLINE'
  | 'RESPONSE_LIMIT' | 'INVALID_RESPONSE' | 'AGENT_REJECTED' | 'AGENT_UNAVAILABLE' | 'DELIVERY_UNKNOWN';
const messages: Record<AgentTransportCode, string> = {
  INVALID_REQUEST: 'Agent request is invalid', UNSUPPORTED_REF: 'Registered Agent transport is not available',
  REQUEST_ABORTED: 'Agent request was aborted; remote work was not cancelled',
  REQUEST_DEADLINE: 'Agent request deadline elapsed; remote work was not cancelled',
  RESPONSE_LIMIT: 'Agent response exceeded its budget', INVALID_RESPONSE: 'Agent response is invalid',
  AGENT_REJECTED: 'Agent rejected the request', AGENT_UNAVAILABLE: 'Agent transport is unavailable',
  DELIVERY_UNKNOWN: 'Agent delivery result is unknown; reconcile the original operation',
};
export class AgentTransportError extends Error {
  readonly remoteCancellation = false;
  constructor(readonly code: AgentTransportCode, readonly delivery: AgentDelivery, readonly status?: number) {
    super(messages[code]); this.name = 'AgentTransportError';
  }
}
export function invalidRequest(): never { throw new AgentTransportError('INVALID_REQUEST', 'definitely-not-delivered'); }
