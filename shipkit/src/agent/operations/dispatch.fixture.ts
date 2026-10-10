// Real HTTP and durable JobStore; isolated runners refuse Docker mutation.
import { mock } from 'node:test';
import type { TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentRole, BuildRequest } from '../../shared/types.js';
import type { AgentOperationDependencies } from './contracts.js';
const realExec = await import('../../shared/exec.js');
mock.module('../../shared/exec.js', { namedExports: { ...realExec,
  exec: async (cmd: string, args: string[], options: never) => {
    if (cmd !== 'docker') return realExec.exec(cmd, args, options);
    if (args[0] !== 'version') throw new Error('isolated fixture refuses Docker mutation');
    return { code: 0, stdout: '28.3.0', stderr: '', truncated: false, timedOut: false };
  },
} });
export const builds: BuildRequest[] = [];
mock.module('../handlers-build.js', { namedExports: {
  runBuild: async (_root: string, request: BuildRequest) => { builds.push(request); return { name: 'api', tag: 'test', localImage: 'mock/api' }; },
} });
mock.module('../handlers-push.js', { namedExports: { runPush: async () => ({ imageRef: 'mock/api@sha256:' + 'a'.repeat(64) }) } });
mock.module('../handlers-deploy.js', { namedExports: {
  runDeploy: async () => ({ app: 'app', imageRef: 'mock/api', releaseId: 'release-123' }),
  runRollback: async () => ({ app: 'app', imageRef: 'mock/api', releaseId: 'release-124' }),
} });
const realGroup = await import('../handlers-group-deploy.js');
mock.module('../handlers-group-deploy.js', { namedExports: { ...realGroup, runGroupDeploy: async () => ({ releaseId: 'release-123' }) } });
mock.module('../handlers-group-rollback.js', { namedExports: { runGroupRollback: async () => ({ releaseId: 'release-124' }) } });
mock.module('../handlers-verify.js', { namedExports: { runVerifyPush: async () => ({ ok: true }), runVerifyPull: async () => ({ ok: true }) } });
const { JobStore: RealJobStore } = await import('../jobs.js');
const stores = new Map<string, InstanceType<typeof RealJobStore>>();
mock.module('../jobs.js', { namedExports: {
  JobStore: class extends RealJobStore { constructor(root: string) { super(root); stores.set(root, this); } },
} });
const { ReleaseStore } = await import('../release.js');
const { SecurityStore } = await import('../security.js');
const { startAgent } = await import('../server.js');
export const { createAgentOperations } = await import('./dispatcher.js');
export async function reloadJobs(root: string) {
  const jobs = new RealJobStore(root);
  await jobs.loadPersisted();
  return jobs;
}

export async function dispatchFixture(t: TestContext, role: AgentRole = 'both') {
  const root = await mkdtemp(path.join(tmpdir(), 'ship-dispatch-'));
  const agent = await startAgent({ role, token: 'dispatch-master', host: '127.0.0.1', port: 0, workRoot: root });
  const jobs = stores.get(root)!;
  const deps: AgentOperationDependencies = { role, workRoot: root, jobs,
    releases: new ReleaseStore(path.join(root, 'apps')), dockerOk: async () => true };
  t.after(async () => { await agent.close(); await jobs.drain(); stores.delete(root); await rm(root, { recursive: true, force: true }); });
  const security = new SecurityStore(path.join(root, 'security.json')); await security.load();
  const paired = async (pairRole: 'builder' | 'runtime') => {
    const code = await security.createCode(pairRole, 1);
    return (await security.exchange(code.code, 'dispatch-test'))!.token;
  };
  const request = async (endpoint: string, body?: unknown, token = 'dispatch-master', method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(agent.url + endpoint, { method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { root, agent, jobs, deps, operations: createAgentOperations(deps), paired, request };
}
export const buildInput: BuildRequest = { operationId: 'dispatch:build:api', source: {
  type: 'tarball', id: '11111111-1111-1111-1111-111111111111' }, spec: { name: 'api' } };
export const groupInput = { operationId: 'dispatch:deploy:group', schemaVersion: 2 as const, app: 'app', project: 'isolated', env: 'test',
  spec: { schemaVersion: 2 as const, name: 'app', services: { api: {} } },
  changed: { api: { imageRef: `registry/api@sha256:${'a'.repeat(64)}` } }, baseReleaseId: null };
