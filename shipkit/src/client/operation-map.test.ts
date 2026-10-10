import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DirectRef } from './agent-ref.js';
import { DirectAgentTransport } from './direct-agent-transport.js';
import { AGENT_OPERATION_POLICY } from './operation-policy.js';
import type { AgentOperationInput, JsonAgentOperation } from './operation-contracts.js';
import { directHttpFixture } from './direct-test.fixture.js';

test('closed 21-operation contract maps actual HTTP methods/query/body and preserves legacy text', async t => {
  const jobId = randomUUID(), uploadId = randomUUID(), secret = randomBytes(32).toString('hex'), seen: any[] = [];
  const scope = { app: 'web', project: 'github.com/team/project', env: 'staging' }, spec = { name: 'web' };
  const groupSpec = { schemaVersion: 2 as const, name: 'web', services: { server: {} } };
  const job = { id: jobId, type: 'build', status: 'succeeded', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const cases: Array<{ op: JsonAgentOperation; input: any; method: string; route: string; body?: unknown; output: unknown }> = [
    { op: 'status', input: {}, method: 'GET', route: '/api/status', output: { role: 'both', version: '0.5.0', workRoot: '/fixture', docker: false, auth: { role: 'builder', capabilities: ['build'] } } },
    { op: 'listJobs', input: { operationPrefix: 'task:1:' }, method: 'GET', route: '/api/jobs?operationPrefix=task%3A1%3A', output: { jobs: [job] } },
    { op: 'getJob', input: { jobId }, method: 'GET', route: `/api/jobs/${jobId}`, output: job },
    { op: 'logPage', input: { jobId, offset: 3, limit: 4 }, method: 'GET', route: `/api/jobs/${jobId}/log?offset=3&limit=4`, output: { text: 'next', nextOffset: 7, totalBytes: 7, complete: true } },
    { op: 'logTail', input: { jobId, tail: 2000 }, method: 'GET', route: `/api/jobs/${jobId}/log?tail=2000`, output: 'false' },
    { op: 'events', input: { jobId, after: 4 }, method: 'GET', route: `/api/jobs/${jobId}/events?after=4`, output: { events: [], nextSeq: 4, complete: true } },
    { op: 'groupState', input: scope, method: 'GET', route: '/api/group-state?app=web&project=github.com%2Fteam%2Fproject&env=staging', output: { schemaVersion: 2, app: 'web', current: null, services: {} } },
    { op: 'groupHistory', input: scope, method: 'GET', route: '/api/group-history?app=web&project=github.com%2Fteam%2Fproject&env=staging', output: { schemaVersion: 2, app: 'web', current: null, items: [] } },
    { op: 'cancelJob', input: { jobId, reason: '复'.repeat(500) }, method: 'POST', route: `/api/jobs/${jobId}/cancel`, body: { reason: '复'.repeat(500) }, output: job },
    { op: 'build', input: { operationId: 'task:build', source: { type: 'tarball', id: uploadId }, spec }, method: 'POST', route: '/api/build', output: { jobId } },
    { op: 'push', input: { operationId: 'task:push', name: 'web', tag: '0.0.1' }, method: 'POST', route: '/api/push', output: { jobId } },
    { op: 'deployGroup', input: { operationId: 'task:deploy', schemaVersion: 2, ...scope, spec: groupSpec, baseReleaseId: null, changed: { server: { imageRef: `registry.test/web@sha256:${'a'.repeat(64)}` } } }, method: 'POST', route: '/api/deploy-group', output: { jobId } },
    { op: 'rollbackGroup', input: { operationId: 'task:rollback', ...scope, services: ['server'] }, method: 'POST', route: '/api/rollback-group', output: { jobId } },
    { op: 'deploySingle', input: { ...scope, imageRef: 'registry.test/web:0.0.1', spec, envFileContent: 'PUBLIC=1\n' }, method: 'POST', route: '/api/deploy', output: { jobId } },
    { op: 'rollbackSingle', input: scope, method: 'POST', route: '/api/rollback', output: { jobId } },
    { op: 'gcPreview', input: {}, method: 'POST', route: '/api/gc', body: { dryRun: true }, output: { mode: 'preview', protectedRefs: [], candidates: [] } },
    { op: 'gcExecute', input: {}, method: 'POST', route: '/api/gc', body: { dryRun: false }, output: { jobId } },
    { op: 'registryCredentials', input: { kind: 'pull', user: 'fixture', password: secret }, method: 'PUT', route: '/api/registry-creds', output: { ok: true, kind: 'pull', stored: true } },
    { op: 'registryVerifyPush', input: { registry: 'registry.test', namespace: 'team' }, method: 'POST', route: '/api/verify/registry', body: { registry: 'registry.test', namespace: 'team', mode: 'push' }, output: { jobId } },
    { op: 'registryVerifyPull', input: { registry: 'registry.test', ref: 'registry.test/web:0.0.1' }, method: 'POST', route: '/api/verify/registry', body: { registry: 'registry.test', ref: 'registry.test/web:0.0.1', mode: 'pull' }, output: { jobId } },
  ];
  const fixture = await directHttpFixture(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks), index = seen.length, row = cases[index];
    seen.push({ method: req.method, route: req.url, authenticated: req.headers.authorization === `Bearer ${secret}`, bytes,
      contentType: req.headers['content-type'] });
    res.writeHead(200, { 'content-type': row?.op === 'logTail' ? 'text/plain' : 'application/json' });
    res.end(row?.op === 'logTail' ? row.output as string : JSON.stringify(row?.output ?? { id: uploadId }));
  });
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shipkit-source-map-'));
  try {
    const transport = new DirectAgentTransport(), ref = new DirectRef({ url: fixture.url, token: secret });
    assert.equal(Object.keys(AGENT_OPERATION_POLICY).length, 21); assert(!JSON.stringify(ref).includes(secret));
    for (const row of cases) await t.test(row.op, async () => {
      const output = await transport.call(ref, row.op, row.input as AgentOperationInput[JsonAgentOperation], { deadline: Date.now() + 5000 });
      const actual = seen.at(-1); assert.equal(actual.method, row.method); assert.equal(actual.route, row.route); assert(actual.authenticated);
      if (row.method !== 'GET') {
        const actualBody = JSON.parse(actual.bytes.toString());
        assert(JSON.stringify(actualBody) === JSON.stringify(row.body ?? row.input));
      } else assert.equal(actual.bytes.length, 0);
      assert.deepEqual(output, row.op === 'listJobs' ? (row.output as { jobs: unknown }).jobs : row.output);
    });
    await t.test('sourceUpload', async () => {
      const bytes = gzipSync('owned fixture source'), file = path.join(directory, 'source.tar.gz'); await writeFile(file, bytes, { mode: 0o600 });
      const result = await transport.uploadSource(ref, { path: file, bytes: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }, { deadline: Date.now() + 5000 });
      const actual = seen.at(-1); assert.equal(actual.method, 'POST'); assert.equal(actual.route, '/api/sources');
      assert.equal(actual.contentType, 'application/gzip'); assert(actual.authenticated); assert(actual.bytes.equals(bytes)); assert.equal(result.id, uploadId);
    });
    assert.equal(seen.length, 21); assert(Object.values(AGENT_OPERATION_POLICY).every(row => !row.automaticRetry));
  } finally { await fixture.close(); await rm(directory, { recursive: true, force: true }); }
});
