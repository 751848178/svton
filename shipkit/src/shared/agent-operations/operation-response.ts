import type { AgentOperationOutput, AgentOperation, AgentOperationInput } from './operation-contracts.js';
import { isRecord, isJobId } from './operation-validation.js';
import { AgentTransportError } from './transport-error.js';
const text = (value: unknown): value is string => typeof value === 'string';
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);
const counter = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const role = (value: unknown) => ['builder', 'runtime', 'both'].includes(String(value));
function job(value: unknown): boolean {
  return isRecord(value) && isJobId(value.id)
    && ['build', 'push', 'deploy', 'rollback', 'gc', 'verify', 'group-deploy', 'group-rollback'].includes(String(value.type))
    && ['queued', 'running', 'cancel-requested', 'cancelled', 'succeeded', 'failed'].includes(String(value.status))
    && text(value.createdAt) && text(value.updatedAt);
}
function serviceMap(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every(row => isRecord(row) && text(row.imageRef) && typeof row.hasEnv === 'boolean');
}
/** Protocol shape validation; Job completion/cancellation and archive ownership stay above transport. */
export function operationResponse<K extends AgentOperation>(operation: K, value: unknown, input: AgentOperationInput[K]): AgentOperationOutput[K] {
  let valid = false, result = value;
  if (operation === 'logTail') valid = text(value);
  else if (isRecord(value)) {
    switch (operation) {
      case 'status': valid = role(value.role) && text(value.version) && text(value.workRoot) && typeof value.docker === 'boolean'
        && (value.auth === undefined || (isRecord(value.auth) && role(value.auth.role) && strings(value.auth.capabilities))); break;
      case 'listJobs': valid = Array.isArray(value.jobs) && value.jobs.every(job); result = value.jobs; break;
      case 'getJob': case 'cancelJob': valid = job(value) && value.id === (input as { jobId: string }).jobId; break;
      case 'logPage': valid = text(value.text) && counter(value.nextOffset) && counter(value.totalBytes)
        && Number(value.nextOffset) <= Number(value.totalBytes) && Number(value.nextOffset) >= ((input as { offset?: number }).offset ?? 0)
        && typeof value.complete === 'boolean'; break;
      case 'events': valid = Array.isArray(value.events) && value.events.every(row => isRecord(row) && counter(row.seq)
        && text(row.ts) && text(row.phase) && text(row.event)) && counter(value.nextSeq) && typeof value.complete === 'boolean'; break;
      case 'groupState': valid = value.schemaVersion === 2 && value.app === (input as { app: string }).app
        && (value.current === null || text(value.current)) && serviceMap(value.services); break;
      case 'groupHistory': valid = value.schemaVersion === 2 && value.app === (input as { app: string }).app
        && (value.current === null || text(value.current)) && Array.isArray(value.items) && value.items.every(row => isRecord(row)
          && text(row.releaseId) && (row.parentReleaseId === null || text(row.parentReleaseId)) && strings(row.changedServices)
          && text(row.createdAt) && ['deploy', 'rollback'].includes(String(row.event)) && typeof row.rollbackAvailable === 'boolean'
          && (row.targetSnapshotId === null || text(row.targetSnapshotId)) && serviceMap(row.services) && serviceMap(row.restoreServices)); break;
      case 'gcPreview': valid = value.mode === 'preview' && strings(value.protectedRefs) && Array.isArray(value.candidates)
        && value.candidates.every(row => isRecord(row) && text(row.imageRef) && text(row.app)); break;
      case 'registryCredentials': valid = value.ok === true && value.stored === true && value.kind === (input as { kind: string }).kind; break;
      case 'sourceUpload': valid = isJobId(value.id); break;
      default: valid = isJobId(value.jobId); break;
    }
  }
  if (!valid) throw new AgentTransportError('INVALID_RESPONSE', 'delivery-unknown');
  return result as AgentOperationOutput[K];
}
