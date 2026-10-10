import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation } from '../../shared/agent-operations/operation-contracts.js';
import type { AgentRole } from '../../shared/types.js';
import { HttpFail } from '../http-fail.js';
import { jobReadRole } from '../job-read.js';
import { authorizeOperation } from './authorization.js';
import type { AgentOperationDependencies, AgentOperations, OperationHandlers } from './contracts.js';
import { lifecycleOperations } from './lifecycle.js';
import { jobOperations } from './jobs.js';
import { imageOperations } from './images.js';
import { groupOperations } from './groups.js';
import { registryOperations } from './registry.js';
import { uploadSource } from './source-upload.js';
import { operationInput } from './input.js';

/** Closed operation names; execution never dispatches a URL, HTTP context or arbitrary command. */
export function createAgentOperations(deps: AgentOperationDependencies): AgentOperations {
  const handlers: OperationHandlers = { ...lifecycleOperations(deps), ...jobOperations(deps),
    ...imageOperations(deps), ...groupOperations(deps), ...registryOperations(deps) };
  return {
    async dispatch(context, operation, raw) {
      if (!Object.hasOwn(handlers, operation)) throw new HttpFail(400, 'bad_request', 'unsupported agent operation');
      const role = jobReadRole(deps.role, context.role);
      const input = operationInput(deps, { ...context, role }, operation, raw);
      const handler = handlers[operation] as (input: AgentOperationInput[typeof operation], role: AgentRole) => Promise<AgentOperationOutput[typeof operation]>;
      // Return detached JSON data: typed callers cannot mutate live JobStore objects.
      return JSON.parse(JSON.stringify(await handler(input, role)));
    },
    async uploadSource(context, source) {
      const role = jobReadRole(deps.role, context.role);
      authorizeOperation('sourceUpload', role, undefined);
      return uploadSource(deps, source);
    },
  };
}
export type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation };
