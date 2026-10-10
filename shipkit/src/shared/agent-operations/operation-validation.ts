import { validEnvironmentIdentity, validProjectIdentity } from '../deployment-identity.js';
import { validateSpec } from '../spec-schema.js';
import { validateProjectSpec } from '../spec-v2.js';
import type { AgentOperationInput, JsonAgentOperation } from './operation-contracts.js';
import { AGENT_JSON_BYTES, AGENT_OPERATION_POLICY } from './operation-policy.js';
import { invalidRequest } from './transport-error.js';

const fields: Record<JsonAgentOperation, readonly string[]> = {
  status: [], listJobs: ['operationPrefix'], getJob: ['jobId'], logPage: ['jobId', 'offset', 'limit'],
  logTail: ['jobId', 'tail'], events: ['jobId', 'after'], groupState: ['app', 'project', 'env'], groupHistory: ['app', 'project', 'env'],
  cancelJob: ['jobId', 'reason'], build: ['operationId', 'source', 'spec', 'tag'], push: ['operationId', 'name', 'tag', 'registry', 'namespace'],
  deployGroup: ['operationId', 'schemaVersion', 'app', 'project', 'env', 'spec', 'changed', 'baseReleaseId'],
  rollbackGroup: ['operationId', 'app', 'project', 'env', 'services', 'baseReleaseId', 'targetReleaseId'],
  deploySingle: ['app', 'project', 'env', 'imageRef', 'spec', 'envFileContent', 'keepEnv'], rollbackSingle: ['app', 'project', 'env'],
  gcPreview: [], gcExecute: [], registryCredentials: ['kind', 'user', 'password'],
  registryVerifyPush: ['registry', 'namespace'], registryVerifyPull: ['registry', 'ref', 'digest'],
};
export const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isJobId = (value: unknown): value is string => typeof value === 'string' && value.length === 36 && JOB_ID.test(value);
const operationId = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/;
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function text(value: unknown, max = AGENT_JSON_BYTES, empty = false): value is string {
  return typeof value === 'string' && (empty || value.length > 0) && Buffer.byteLength(value) <= max;
}
function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): boolean {
  return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
}
function identity(input: Record<string, unknown>): void {
  if (!text(input.app, 63) || !/^[a-z][a-z0-9-]{0,62}$/.test(input.app)
    || !validProjectIdentity(input.project) || !validEnvironmentIdentity(input.env)) invalidRequest();
}
function strings(input: Record<string, unknown>, names: string[], optional: string[] = []): void {
  if (names.some(key => !text(input[key])) || optional.some(key => input[key] !== undefined && !text(input[key]))) invalidRequest();
}
/** Freeze a JSON DTO before validation/dispatch, never pass caller HTTP options through. */
export interface OperationInputOptions { readonly compatibility: 'legacy-http' }
export function captureOperationInput<K extends JsonAgentOperation>(operation: K, raw: AgentOperationInput[K], options?: OperationInputOptions): AgentOperationInput[K] {
  try {
    if (!Object.hasOwn(AGENT_OPERATION_POLICY, operation) || operation === ('sourceUpload' as string)) invalidRequest();
    if (options !== undefined && (!isRecord(options) || Object.keys(options).some(key => key !== 'compatibility') || options.compatibility !== 'legacy-http')) invalidRequest();
    const encoded = JSON.stringify(raw);
    if (!encoded || Buffer.byteLength(encoded) > AGENT_JSON_BYTES) invalidRequest();
    const input: unknown = JSON.parse(encoded);
    if (!isRecord(input) || (options === undefined && Object.keys(input).some(key => !fields[operation].includes(key)))) invalidRequest();
    if ('jobId' in input && !isJobId(input.jobId)) invalidRequest();
    if (['getJob', 'logPage', 'logTail', 'events', 'cancelJob'].includes(operation) && !input.jobId) invalidRequest();
    if (input.operationId !== undefined && (typeof input.operationId !== 'string' || !operationId.test(input.operationId))) invalidRequest();
    switch (operation) {
      case 'listJobs': if (input.operationPrefix !== undefined && (typeof input.operationPrefix !== 'string' || !operationId.test(input.operationPrefix))) invalidRequest(); break;
      case 'logPage': if ((input.offset !== undefined && !integer(input.offset)) || (input.limit !== undefined && !integer(input.limit, 4, 131072))) invalidRequest(); break;
      case 'logTail': if (input.tail !== undefined && !integer(input.tail, 1, 2000)) invalidRequest(); break;
      case 'events': if (input.after !== undefined && !integer(input.after)) invalidRequest(); break;
      case 'cancelJob': if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 500)) invalidRequest(); break;
      case 'groupState': case 'groupHistory': case 'rollbackSingle': identity(input); break;
      case 'build': {
        validateSpec(input.spec); if (!isRecord(input.source)) invalidRequest();
        if (input.source.type === 'git') {
          if (Object.keys(input.source).some(key => !['type', 'repo', 'ref', 'token', 'username'].includes(key))) invalidRequest();
          strings(input.source, ['repo'], ['ref', 'token', 'username']);
        } else if (input.source.type !== 'tarball' || Object.keys(input.source).some(key => !['type', 'id'].includes(key))
          || !isJobId(input.source.id)) invalidRequest();
        if (input.tag !== undefined && !text(input.tag, 200)) invalidRequest(); break;
      }
      case 'push': strings(input, ['name', 'tag'], ['registry', 'namespace']); break;
      case 'deploySingle':
        identity(input); strings(input, ['imageRef']); validateSpec(input.spec);
        if ((input.envFileContent !== undefined && !text(input.envFileContent, AGENT_JSON_BYTES, true))
          || (input.keepEnv !== undefined && typeof input.keepEnv !== 'boolean')) invalidRequest(); break;
      case 'deployGroup':
        identity(input); validateProjectSpec(input.spec);
        if (input.schemaVersion !== 2 || !isRecord(input.changed) || !Object.keys(input.changed).length) invalidRequest();
        for (const change of Object.values(input.changed)) {
          if (!isRecord(change) || !text(change.imageRef) || !/@sha256:[0-9a-f]{64}$/.test(change.imageRef)) invalidRequest();
        }
        if (input.baseReleaseId !== undefined && input.baseReleaseId !== null && !text(input.baseReleaseId, 40)) invalidRequest(); break;
      case 'rollbackGroup':
        identity(input);
        if (input.services !== undefined && (!Array.isArray(input.services) || !input.services.length || input.services.some(value => !text(value, 63)))) invalidRequest();
        strings(input, [], ['baseReleaseId', 'targetReleaseId']); break;
      case 'registryCredentials':
        if (!['push', 'pull'].includes(String(input.kind))) invalidRequest(); strings(input, ['user', 'password']); break;
      case 'registryVerifyPush': case 'registryVerifyPull':
        if (!text(input.registry, 260) || !/^[a-zA-Z0-9][a-zA-Z0-9.-]*(:\d{1,5})?$/.test(input.registry)) invalidRequest();
        if (operation === 'registryVerifyPush') {
          if (!text(input.namespace, 61) || !/^[a-z0-9][a-z0-9._-]{0,60}$/.test(input.namespace)) invalidRequest();
        } else {
          if (!text(input.ref) || !input.ref.startsWith(`${input.registry}/`) || /\s/.test(input.ref)
            || (input.digest !== undefined && (!text(input.digest, 71) || !/^sha256:[0-9a-f]{64}$/.test(input.digest)))) invalidRequest();
        } break;
      default: break;
    }
    return input as unknown as AgentOperationInput[K];
  } catch { invalidRequest(); }
}
