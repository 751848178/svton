import type { AgentOperation } from './operation-contracts.js';
export interface OperationPolicy { readonly role: 'either' | 'builder' | 'runtime' | 'job' | 'credential-kind'; readonly mutation: boolean; readonly deduplicated: boolean; readonly automaticRetry: false }
const read = (role: OperationPolicy['role']): OperationPolicy => Object.freeze({ role, mutation: false, deduplicated: false, automaticRetry: false });
const control = (role: OperationPolicy['role'], deduplicated = false): OperationPolicy => Object.freeze({ role, mutation: true, deduplicated, automaticRetry: false });
export const AGENT_OPERATION_POLICY: Readonly<Record<AgentOperation, OperationPolicy>> = Object.freeze({
  status: read('either'), listJobs: read('either'), getJob: read('job'), logPage: read('job'), logTail: read('job'),
  events: read('job'), groupState: read('runtime'), groupHistory: read('runtime'), cancelJob: control('job'),
  sourceUpload: control('builder'), build: control('builder', true), push: control('builder', true),
  deployGroup: control('runtime', true), rollbackGroup: control('runtime', true), deploySingle: control('runtime'),
  rollbackSingle: control('runtime'), gcPreview: read('runtime'), gcExecute: control('runtime'),
  registryCredentials: control('credential-kind'), registryVerifyPush: control('builder'), registryVerifyPull: control('runtime'),
});
export const AGENT_JSON_BYTES = 8 * 1024 * 1024;
export const AGENT_RESPONSE_BYTES = 8 * 1024 * 1024;
export const AGENT_SOURCE_BYTES = 300 * 1024 * 1024;
