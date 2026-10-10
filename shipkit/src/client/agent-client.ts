import { DirectRef, registeredRef, type AgentRef, type DirectConnection } from './agent-ref.js';
import { DirectAgentTransport } from './direct-agent-transport.js';
import type { AgentTransport } from './agent-transport.js';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation, SourceArtifact } from './operation-contracts.js';
import { invalidRequest } from './transport-error.js';

/** Runtime dependencies only; never persist them in project snapshots or plans. */
export interface AgentPorts { readonly agentTransport?: AgentTransport; readonly agentSignal?: AbortSignal }

function reference(target: AgentRef | DirectConnection): AgentRef {
  try { return captureReference(target); } catch { return invalidRequest(); }
}
function captureReference(target: AgentRef | DirectConnection): AgentRef {
  if (target instanceof DirectRef) return target;
  if (!target || typeof target !== 'object' || Array.isArray(target)) invalidRequest();
  if ('kind' in target) {
    if (!Object.hasOwn(target, 'kind') || ![Object.prototype, null].includes(Object.getPrototypeOf(target))) invalidRequest();
    const kind = (target as AgentRef).kind;
    if (kind !== 'registered' || Reflect.ownKeys(target).some(key => typeof key !== 'string'
      || !['kind', 'agentId', 'incarnation', 'trustRevision', 'approvedRole', 'bindingRevision'].includes(key))) invalidRequest();
    const ref = target as Extract<AgentRef, { kind: 'registered' }>;
    return registeredRef({ agentId: ref.agentId, incarnation: ref.incarnation, trustRevision: ref.trustRevision,
      approvedRole: ref.approvedRole, ...(Object.hasOwn(ref, 'bindingRevision') ? { bindingRevision: ref.bindingRevision } : {}) });
  }
  return new DirectRef(target as DirectConnection);
}

/** One executor's typed Agent boundary; nested callers explicitly share its captured ports. */
export class AgentClient {
  readonly ports: Readonly<AgentPorts>;
  constructor(input: AgentPorts = {}) {
    const { agentTransport, agentSignal } = input;
    this.ports = Object.freeze({ agentTransport: agentTransport ?? new DirectAgentTransport(), agentSignal });
  }
  private options(timeoutMs: number) {
    const deadline = Date.now() + Math.ceil(timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(deadline)) invalidRequest();
    return { deadline, signal: this.ports.agentSignal };
  }
  call<K extends JsonAgentOperation>(target: AgentRef | DirectConnection, operation: K, input: AgentOperationInput[K], timeoutMs = 20_000): Promise<AgentOperationOutput[K]> {
    return this.ports.agentTransport!.call(reference(target), operation, input, this.options(timeoutMs));
  }
  uploadSource(target: AgentRef | DirectConnection, artifact: SourceArtifact, timeoutMs = 10 * 60_000): Promise<{ id: string }> {
    return this.ports.agentTransport!.uploadSource(reference(target), artifact, this.options(timeoutMs));
  }
}
