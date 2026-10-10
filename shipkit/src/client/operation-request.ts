import type { AgentOperationInput, JsonAgentOperation } from './operation-contracts.js';
export interface DirectOperationRequest { readonly method: 'GET' | 'POST' | 'PUT'; readonly path: string; readonly body?: unknown; readonly text?: true }
const query = (values: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(values)
  .filter(([, value]) => value !== undefined).map(([name, value]): [string, string] => [name, String(value)])).toString();
export function operationRequest<K extends JsonAgentOperation>(operation: K, input: AgentOperationInput[K]): DirectOperationRequest {
  const i = input as unknown as Record<string, string | number | undefined>;
  const group = query({ app: i.app, project: i.project, env: i.env });
  const job = `/api/jobs/${i.jobId}`;
  switch (operation) {
    case 'status': return { method: 'GET', path: '/api/status' };
    case 'listJobs': return { method: 'GET', path: `/api/jobs${i.operationPrefix === undefined ? '' : `?${query({ operationPrefix: i.operationPrefix })}`}` };
    case 'getJob': return { method: 'GET', path: job };
    case 'logPage': return { method: 'GET', path: `${job}/log?${query({ offset: i.offset ?? 0, limit: i.limit ?? 131072 })}` };
    case 'logTail': return { method: 'GET', path: `${job}/log?${query({ tail: i.tail ?? 200 })}`, text: true };
    case 'events': return { method: 'GET', path: `${job}/events?${query({ after: i.after ?? 0 })}` };
    case 'groupState': return { method: 'GET', path: `/api/group-state?${group}` };
    case 'groupHistory': return { method: 'GET', path: `/api/group-history?${group}` };
    case 'cancelJob': return { method: 'POST', path: `${job}/cancel`, body: i.reason === undefined ? {} : { reason: i.reason } };
    case 'build': return { method: 'POST', path: '/api/build', body: input };
    case 'push': return { method: 'POST', path: '/api/push', body: input };
    case 'deployGroup': return { method: 'POST', path: '/api/deploy-group', body: input };
    case 'rollbackGroup': return { method: 'POST', path: '/api/rollback-group', body: input };
    case 'deploySingle': return { method: 'POST', path: '/api/deploy', body: input };
    case 'rollbackSingle': return { method: 'POST', path: '/api/rollback', body: input };
    case 'gcPreview': return { method: 'POST', path: '/api/gc', body: { dryRun: true } };
    case 'gcExecute': return { method: 'POST', path: '/api/gc', body: { dryRun: false } };
    case 'registryCredentials': return { method: 'PUT', path: '/api/registry-creds', body: input };
    case 'registryVerifyPush': return { method: 'POST', path: '/api/verify/registry', body: { ...input, mode: 'push' } };
    case 'registryVerifyPull': return { method: 'POST', path: '/api/verify/registry', body: { ...input, mode: 'pull' } };
  }
}
