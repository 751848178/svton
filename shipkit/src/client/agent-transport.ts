import type { AgentRef } from './agent-ref.js';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation, SourceArtifact } from './operation-contracts.js';
export interface AgentCallOptions { readonly deadline: number; readonly signal?: AbortSignal }
export interface AgentTransport {
  call<K extends JsonAgentOperation>(ref: AgentRef, operation: K, input: AgentOperationInput[K], options: AgentCallOptions): Promise<AgentOperationOutput[K]>;
  uploadSource(ref: AgentRef, artifact: SourceArtifact, options: AgentCallOptions): Promise<AgentOperationOutput['sourceUpload']>;
}
