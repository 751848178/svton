import { AGENT_OPERATION_POLICY } from '../../shared/agent-operations/operation-policy.js';
import type { AgentOperation } from '../../shared/agent-operations/operation-contracts.js';
import type { AgentRole } from '../../shared/types.js';
import { HttpFail } from '../http-fail.js';

export function authorizeOperation(operation: AgentOperation, role: AgentRole, input: unknown): void {
  let required = AGENT_OPERATION_POLICY[operation].role;
  if (required === 'credential-kind') {
    const kind = (input as { kind?: unknown } | undefined)?.kind;
    if (kind !== 'push' && kind !== 'pull') return; // The shared input validator rejects malformed kinds.
    required = kind === 'push' ? 'builder' : 'runtime';
  }
  if ((required === 'builder' || required === 'runtime') && role !== 'both' && role !== required) {
    throw new HttpFail(403, 'wrong_role', `operation requires ${required} credentials on a capable agent`);
  }
}
