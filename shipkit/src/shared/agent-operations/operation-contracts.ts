import type { AgentStatus, BuildRequest, DeployRequest, Job, JobEventsPage, JobLogPage, PushRequest, RollbackRequest } from '../types.js';
import type { GroupDeployRequest, GroupHistoryView, GroupRollbackRequest, GroupStateView } from '../group-protocol.js';
export interface JobInput { jobId: string }
export interface GroupInput { app: string; project: string; env: string }
export interface SourceArtifact { path: string; digest: `sha256:${string}`; bytes: number }
export interface GcPreviewResponse {
  mode: 'preview'; protectedRefs: string[]; candidates: Array<{ imageRef: string; app: string; addedAt?: string }>;
}
export interface AgentOperationInput {
  status: Record<string, never>; listJobs: { operationPrefix?: string }; getJob: JobInput;
  logPage: JobInput & { offset?: number; limit?: number }; logTail: JobInput & { tail?: number };
  events: JobInput & { after?: number }; groupState: GroupInput; groupHistory: GroupInput;
  cancelJob: JobInput & { reason?: string }; sourceUpload: SourceArtifact;
  build: BuildRequest; push: PushRequest; deployGroup: GroupDeployRequest; rollbackGroup: GroupRollbackRequest;
  deploySingle: DeployRequest; rollbackSingle: RollbackRequest; gcPreview: Record<string, never>; gcExecute: Record<string, never>;
  registryCredentials: { kind: 'push' | 'pull'; user: string; password: string };
  registryVerifyPush: { registry: string; namespace: string };
  registryVerifyPull: { registry: string; ref: string; digest?: string };
}
export interface AgentOperationOutput {
  status: AgentStatus; listJobs: Job[]; getJob: Job; logPage: JobLogPage; logTail: string; events: JobEventsPage;
  groupState: GroupStateView; groupHistory: GroupHistoryView; cancelJob: Job; sourceUpload: { id: string };
  build: { jobId: string }; push: { jobId: string }; deployGroup: { jobId: string }; rollbackGroup: { jobId: string };
  deploySingle: { jobId: string }; rollbackSingle: { jobId: string }; gcPreview: GcPreviewResponse; gcExecute: { jobId: string };
  registryCredentials: { ok: true; kind: 'push' | 'pull'; stored: true };
  registryVerifyPush: { jobId: string }; registryVerifyPull: { jobId: string };
}
export type AgentOperation = keyof AgentOperationInput;
export type JsonAgentOperation = Exclude<AgentOperation, 'sourceUpload'>;
