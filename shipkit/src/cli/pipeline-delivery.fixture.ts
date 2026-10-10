import type { AgentRef } from '../client/agent-ref.js';
import type { AgentCallOptions } from '../client/agent-transport.js';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation } from '../client/operation-contracts.js';
import { AgentTransportError, type AgentDelivery } from '../client/transport-error.js';
import { RecordingAgent } from '../platform/transport-injection.fixture.js';

export class FailingBuilder extends RecordingAgent {
  attempts = 0;
  constructor(readonly phase: 'build' | 'push', readonly delivery: AgentDelivery) { super('one'); }
  override async call<K extends JsonAgentOperation>(ref: AgentRef, operation: K, input: AgentOperationInput[K], options: AgentCallOptions): Promise<AgentOperationOutput[K]> {
    if (operation !== this.phase) return super.call(ref, operation, input, options);
    this.attempts++;
    // Actual typed acknowledgement and Job row exist, but this test seam loses its response.
    if (this.delivery === 'delivery-unknown') await super.call(ref, operation, input, options);
    throw new AgentTransportError(this.delivery === 'delivery-unknown' ? 'DELIVERY_UNKNOWN'
      : this.delivery === 'rejected' ? 'AGENT_REJECTED' : 'AGENT_UNAVAILABLE', this.delivery);
  }
}
