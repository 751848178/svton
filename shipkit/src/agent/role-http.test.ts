// Actual loopback HTTP/auth/JobStore; synthetic Job runners prevent Docker mutations.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentRole } from '../shared/types.js';
import type { JobControl } from './job-control.js';
const docker = await import('./docker.js');
mock.module('./docker.js', { namedExports: { ...docker, dockerAvailable: async () => true } });
let buildGate = Promise.resolve(), runtimeGate = Promise.resolve();
const runner = (kind: 'builder' | 'runtime') => async (_root: string, _input: unknown,
  log: (text: string) => void, control?: JobControl) => {
  log(`${kind}-only-job-output`);
  await (kind === 'builder' ? buildGate : runtimeGate);
  control?.checkpoint();
  return kind === 'builder' ? { tag: 'fixture' } : { releaseId: 'fixture-release', verification: 'passed' };
};
mock.module('./handlers-build.js', { namedExports: { runBuild: runner('builder') } });
const groupDeploy = await import('./handlers-group-deploy.js');
mock.module('./handlers-group-deploy.js', { namedExports: { ...groupDeploy, runGroupDeploy: runner('runtime') } });
const { startAgent } = await import('./server.js');
const { SecurityStore } = await import('./security.js');
const { JobStore } = await import('./jobs.js');
const MASTER = 'isolated-role-master';
const headers = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
async function fixture(role: AgentRole, seed = false) {
  const root = await mkdtemp(path.join(tmpdir(), 'shipkit-role-http-'));
  const store = new JobStore(root), seeded: string[] = [];
  if (seed) {
    for (const type of ['build', 'group-deploy'] as const) seeded.push((await store.create(type, async () => ({}))).id);
    await store.drain();
  }
  const security = new SecurityStore(path.join(root, 'security.json')); await security.load();
  const codes = { builder: await security.createCode('builder', 1), runtime: await security.createCode('runtime', 1) };
  const agent = await startAgent({ role, token: MASTER, host: '127.0.0.1', port: 0,
    workRoot: root, registration: { mode: 'disabled' } });
  const request = (route: string, token: string, body?: unknown) => fetch(`${agent.url}${route}`, {
    method: body === undefined ? 'GET' : 'POST', headers: headers(token),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const tokens: Record<string, string> = {};
  for (const kind of ['builder', 'runtime'] as const) {
    const response = await request('/api/pairing/exchange', '', { code: codes[kind].code, label: 'isolated-role-test' });
    assert.equal(response.status, 200);
    tokens[kind] = ((await response.json()) as { token: string }).token;
  }
  return { root, agent, request, tokens, seeded, close: async () => { await agent.close(); await rm(root, { recursive: true, force: true }); } };
}
const reads = (id: string) => [`/api/jobs/${id}`, `/api/jobs/${id}/log?tail=20`,
  `/api/jobs/${id}/log?offset=0&limit=131072`, `/api/jobs/${id}/events?after=0`];
async function denied(response: Response, token: string, id: string, code = 403) {
  assert.equal(response.status, code);
  const body = await response.text();
  assert.equal(body.includes(token), false); assert.equal(body.includes(id), false);
  assert.equal(body.includes('only-job-output'), false);
}
test('paired HTTP credentials cannot read, archive or cancel another Job role; master both remains valid', async () => {
  let releaseBuild!: () => void, releaseRuntime!: () => void;
  buildGate = new Promise<void>(resolve => { releaseBuild = resolve; });
  runtimeGate = new Promise<void>(resolve => { releaseRuntime = resolve; });
  const f = await fixture('both'), ids: string[] = [];
  try {
    const build = await f.request('/api/build', MASTER, { operationId: 'role-http:build:api',
      source: { type: 'git', repo: 'https://example.invalid/fixture.git' }, spec: { name: 'api' } });
    assert.equal(build.status, 202); ids.push(((await build.json()) as { jobId: string }).jobId);
    const deploy = await f.request('/api/deploy-group', MASTER, { operationId: 'role-http:deploy:group',
      schemaVersion: 2, app: 'role-http', project: 'isolated', env: 'qa',
      spec: { schemaVersion: 2, name: 'role-http', services: { api: {} } },
      changed: { api: { imageRef: `registry.invalid/api@sha256:${'a'.repeat(64)}` } }, baseReleaseId: null });
    assert.equal(deploy.status, 202); ids.push(((await deploy.json()) as { jobId: string }).jobId);
    for (const [index, allowed, blocked] of [[0, 'builder', 'runtime'], [1, 'runtime', 'builder']] as const) {
      const id = ids[index]!;
      for (const route of reads(id)) {
        await denied(await f.request(route, f.tokens[blocked]!), f.tokens[blocked]!, id);
        assert.equal((await f.request(route, f.tokens[allowed]!)).status, 200);
        assert.equal((await f.request(route, MASTER)).status, 200);
      }
      await denied(await f.request(`/api/jobs/${id}/cancel`, f.tokens[blocked]!, { reason: 'denied' }), f.tokens[blocked]!, id);
      const original = await (await f.request(`/api/jobs/${id}`, MASTER)).json() as { cancellation?: unknown };
      assert.equal(original.cancellation, undefined, 'denied cancellation does not mutate the Job');
      assert.equal((await f.request(`/api/jobs/${id}/cancel`, f.tokens[allowed]!, { reason: 'allowed' })).status, 202);
    }
    for (const [kind, expected] of [['builder', ids[0]], ['runtime', ids[1]]] as const) {
      const body = await (await f.request('/api/jobs?operationPrefix=role-http%3A', f.tokens[kind]!)).json() as { jobs: { id: string }[] };
      assert.deepEqual(body.jobs.map(job => job.id), [expected]);
    }
    const missing = randomUUID();
    for (const id of [missing, '-'.repeat(36)]) for (const route of [...reads(id), `/api/jobs/${id}/cancel`]) {
      await denied(await f.request(route, MASTER, route.endsWith('/cancel') ? {} : undefined), MASTER, id, 404);
    }
  } finally {
    releaseBuild(); releaseRuntime();
    for (const id of ids) {
      for (let attempt = 0; attempt < 200; attempt++) {
        const job = await (await f.request(`/api/jobs/${id}`, MASTER)).json() as { status: string };
        if (['cancelled', 'succeeded', 'failed'].includes(job.status)) break;
        if (attempt === 199) throw new Error('synthetic Job did not drain');
        await new Promise<void>(resolve => setTimeout(resolve, 5));
      }
    }
    await f.close();
  }
});
test('actual machine role limits paired and master Job reads even when the persisted ledger has both roles', async () => {
  for (const machine of ['builder', 'runtime'] as const) {
    const f = await fixture(machine, true);
    try {
      const own = f.seeded[machine === 'builder' ? 0 : 1]!, other = f.seeded[machine === 'builder' ? 1 : 0]!;
      const incompatible = f.tokens[machine === 'builder' ? 'runtime' : 'builder']!;
      for (const route of reads(own)) await denied(await f.request(route, incompatible), incompatible, own);
      await denied(await f.request(`/api/jobs/${own}/cancel`, incompatible, {}), incompatible, own);
      assert.equal((await f.request('/api/jobs', incompatible)).status, 403);
      for (const route of reads(own)) for (const token of [MASTER, f.tokens[machine]!]) {
        assert.equal((await f.request(route, token)).status, 200);
      }
      for (const route of reads(other)) await denied(await f.request(route, MASTER), MASTER, other);
      await denied(await f.request(`/api/jobs/${other}/cancel`, MASTER, {}), MASTER, other);
      for (const token of [MASTER, f.tokens[machine]!]) {
        assert.equal((await f.request(`/api/jobs/${own}/cancel`, token, {})).status, 200, 'same-role terminal cancellation stays idempotent');
      }
      const listed = await (await f.request('/api/jobs', MASTER)).json() as { jobs: { id: string }[] };
      assert.deepEqual(listed.jobs.map(job => job.id), [own]);
    } finally { await f.close(); }
  }
});
