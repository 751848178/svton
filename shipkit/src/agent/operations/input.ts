import { AGENT_JSON_BYTES, AGENT_OPERATION_POLICY } from '../../shared/agent-operations/operation-policy.js';
import { captureOperationInput } from '../../shared/agent-operations/operation-validation.js';
import { AgentTransportError } from '../../shared/agent-operations/transport-error.js';
import type { AgentOperationInput, JsonAgentOperation } from '../../shared/agent-operations/operation-contracts.js';
import { validateSpec } from '../../shared/spec-schema.js';
import { validateProjectSpec } from '../../shared/spec-v2.js';
import { readJob } from '../job-read.js';
import { HttpFail } from '../http-fail.js';
import type { AgentOperationContext, AgentOperationDependencies } from './contracts.js';
import { authorizeOperation } from './authorization.js';

function snapshot<K extends JsonAgentOperation>(raw: AgentOperationInput[K]): AgentOperationInput[K] {
  try {
    const encoded = JSON.stringify(raw);
    if (!encoded || Buffer.byteLength(encoded) > AGENT_JSON_BYTES) throw new Error('invalid JSON size');
    return JSON.parse(encoded) as AgentOperationInput[K];
  } catch { throw new HttpFail(400, 'bad_request', 'agent operation input is invalid'); }
}

/** Preserve domain error and read-authorization precedence across both entry points. */
export function operationInput<K extends JsonAgentOperation>(d: AgentOperationDependencies,
  context: AgentOperationContext, operation: K, raw: AgentOperationInput[K]): AgentOperationInput[K] {
  // All subsequent authorization/validation/hash/runner accesses use this one plain snapshot.
  const input = snapshot(raw);
  authorizeOperation(operation, context.role, input);
  if (AGENT_OPERATION_POLICY[operation].role === 'job') {
    readJob(d.jobs, (input as { jobId?: string } | undefined)?.jobId ?? '', d.role, context.role);
  }
  const spec = (input as { spec?: unknown } | undefined)?.spec;
  if (operation === 'build' || operation === 'deploySingle') validateSpec(spec);
  if (operation === 'deployGroup') validateProjectSpec(spec);
  try { return captureOperationInput(operation, input, context.compatibility ? { compatibility: context.compatibility } : undefined); }
  catch (error) {
    if (!(error instanceof AgentTransportError)) throw error;
    if (operation === 'listJobs') throw new HttpFail(400, 'invalid_operation', 'invalid operationPrefix');
    if (operation === 'logPage' || operation === 'events') throw new HttpFail(400, 'bad_request', 'invalid cursor or limit');
    throw new HttpFail(400, 'bad_request', 'agent operation input is invalid');
  }
}
