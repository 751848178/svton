import type { Readable } from 'node:stream';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation } from '../../shared/agent-operations/operation-contracts.js';
import type { AgentRole } from '../../shared/types.js';
import type { JobStore } from '../jobs.js';
import type { ReleaseStore } from '../release.js';

export interface AgentOperationDependencies {
  role: AgentRole;
  workRoot: string;
  jobs: JobStore;
  releases: ReleaseStore;
  dockerOk(): Promise<boolean>;
}
export interface AgentOperationContext {
  role: AgentRole;
  /** Only the legacy HTTP adapter opts into retaining unknown JSON fields. */
  compatibility?: 'legacy-http';
}
export type OperationHandlers = {
  [K in JsonAgentOperation]: (input: AgentOperationInput[K], role: AgentRole) => Promise<AgentOperationOutput[K]>;
};
export interface AgentOperations {
  dispatch<K extends JsonAgentOperation>(context: AgentOperationContext, operation: K,
    input: AgentOperationInput[K]): Promise<AgentOperationOutput[K]>;
  uploadSource(context: AgentOperationContext, source: Readable): Promise<AgentOperationOutput['sourceUpload']>;
}
