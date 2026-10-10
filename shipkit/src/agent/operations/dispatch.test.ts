import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readdir, stat, mkdir, writeFile, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { buildInput, dispatchFixture, builds, createAgentOperations, groupInput } from './dispatch.fixture.js';

test('typed operation captures input before asynchronous execution and rejects URL or source path dispatch', async t => {
  const f = await dispatchFixture(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const operations = createAgentOperations({ ...f.deps, dockerOk: async () => { await gate; return true; } });
  const request = structuredClone(buildInput), count = builds.length;
  const pending = operations.dispatch({ role: 'builder' }, 'build', request);
  request.spec.name = 'modified-after-call';
  release(); await pending; await f.jobs.drain();
  assert.equal(builds[count]!.spec.name, 'api');
  await assert.rejects(operations.dispatch({ role: 'builder' }, '/api/build' as never, {} as never), { status: 400 });
  await assert.rejects(operations.dispatch({ role: 'builder' }, 'sourceUpload' as never, { path: '/etc/passwd' } as never), { status: 400 });
  await assert.rejects(operations.dispatch({ role: 'builder' }, '__proto__' as never, {} as never), { status: 400 });
});

test('all operation families use the common durable store and approved runtime or builder capabilities', async t => {
  const f = await dispatchFixture(t);
  const builder = { role: 'builder' as const }, runtime = { role: 'runtime' as const };
  const accepted = await Promise.all([
    f.operations.dispatch(builder, 'build', buildInput),
    f.operations.dispatch(builder, 'push', { name: 'api', tag: 'test', registry: 'example.invalid' }),
    f.operations.dispatch(runtime, 'deployGroup', groupInput),
    f.operations.dispatch(runtime, 'rollbackGroup', { app: 'app', project: 'isolated', env: 'test' }),
    f.operations.dispatch(runtime, 'deploySingle', { app: 'legacy', project: 'isolated', env: 'test', imageRef: 'example.invalid/api', spec: { name: 'api' } }),
    f.operations.dispatch(runtime, 'rollbackSingle', { app: 'legacy', project: 'isolated', env: 'test' }),
    f.operations.dispatch(builder, 'registryVerifyPush', { registry: 'example.invalid', namespace: 'audit' }),
    f.operations.dispatch(runtime, 'registryVerifyPull', { registry: 'example.invalid', ref: 'example.invalid/api' }),
    f.operations.dispatch(runtime, 'gcExecute', {}),
  ]);
  await f.jobs.drain();
  assert.equal(new Set(accepted.map(result => result.jobId)).size, 9);
  for (const result of accepted) assert.equal(f.jobs.get(result.jobId)!.status, 'succeeded');
  const identity = { app: 'fresh', project: 'isolated', env: 'test' };
  assert.equal((await f.operations.dispatch(runtime, 'groupState', identity)).current, null);
  assert.deepEqual((await f.operations.dispatch(runtime, 'groupHistory', identity)).items, []);
  assert.equal((await f.operations.dispatch(runtime, 'gcPreview', {})).mode, 'preview');
  const stored = await f.operations.dispatch(builder, 'registryCredentials', { kind: 'push', user: 'test-user', password: 'private-sentinel' });
  assert.deepEqual(stored, { ok: true, kind: 'push', stored: true });
  assert.equal((await stat(path.join(f.root, 'registry-creds.json'))).mode & 0o777, 0o600);
  assert.doesNotMatch(JSON.stringify(await f.operations.dispatch(builder, 'status', {})), /private-sentinel/);
  const jobs = await f.operations.dispatch(builder, 'listJobs', {});
  assert.ok(jobs.every(job => ['build', 'push', 'verify'].includes(job.type)));
});

test('role mismatch and targeted credentials are denied before file writes, stream reads, probes or durable enqueue', async t => {
  const f = await dispatchFixture(t);
  let probes = 0, reads = 0;
  const operations = createAgentOperations({ ...f.deps, dockerOk: async () => { probes++; return true; } });
  const source = new Readable({ read() { reads++; this.push(null); } });
  await assert.rejects(operations.uploadSource({ role: 'runtime' }, source), { status: 403 });
  await assert.rejects(operations.dispatch({ role: 'runtime' }, 'build', buildInput), { status: 403 });
  await assert.rejects(operations.dispatch({ role: 'builder' }, 'deployGroup', groupInput), { status: 403 });
  await assert.rejects(operations.dispatch({ role: 'builder' }, 'registryCredentials', { kind: 'pull', user: 'u', password: 'private-sentinel' }), { status: 403 });
  assert.equal(probes, 0); assert.equal(reads, 0); assert.equal(f.jobs.list().length, 0);
  assert.equal((await readdir(f.root)).includes('registry-creds.json'), false);
  assert.equal((await readdir(f.root)).includes('sources'), false);
  const narrowed = createAgentOperations({ ...f.deps, role: 'runtime' });
  await assert.rejects(narrowed.dispatch({ role: 'builder' }, 'status', {}), { status: 403 });
});

test('typed source stream keeps empty and invalid upload cleanup without echoing tar content', async t => {
  const f = await dispatchFixture(t);
  await assert.rejects(f.operations.uploadSource({ role: 'builder' }, Readable.from([])), { status: 400 });
  await assert.rejects(f.operations.uploadSource({ role: 'builder' }, Readable.from([Buffer.from('private-sentinel')])), error => {
    assert.doesNotMatch(String(error), /private-sentinel/); return (error as { code: string }).code === 'bad_tarball';
  });
  assert.deepEqual(await readdir(path.join(f.root, 'sources')), []);
});

test('typed Readable and HTTP source ports both store only Agent-selected UUID paths', async t => {
  const f = await dispatchFixture(t), input = path.join(f.root, 'fixture-input'), archive = path.join(f.root, 'fixture.tgz');
  await mkdir(input); await writeFile(path.join(input, 'source.txt'), 'source-fixture');
  await promisify(execFile)('tar', ['-czf', archive, '-C', input, '.']);
  const bytes = await readFile(archive);
  const direct = await f.operations.uploadSource({ role: 'builder' }, Readable.from([bytes]));
  const response = await fetch(f.agent.url + '/api/sources', { method: 'POST',
    headers: { authorization: 'Bearer dispatch-master', 'content-type': 'application/octet-stream' }, body: bytes });
  assert.equal(response.status, 201);
  const http = await response.json() as { id: string };
  for (const accepted of [direct, http]) {
    assert.match(accepted.id, /^[0-9a-f-]{36}$/);
    assert.equal(await readFile(path.join(f.root, 'sources', `tar-${accepted.id}`, 'source.txt'), 'utf8'), 'source-fixture');
  }
  assert.equal((await readdir(path.join(f.root, 'sources'))).some(name => name.endsWith('.incoming')), false);
});

test('caller getters are evaluated once; all authorization and schema checks use the same frozen plain DTO', async t => {
  const f = await dispatchFixture(t);
  let specReads = 0, kindReads = 0;
  const request = { ...buildInput, operationId: 'capture:build:api', get spec() {
    specReads++; return { name: specReads === 1 ? 'api' : 'BAD NAME' };
  } };
  await f.operations.dispatch({ role: 'builder' }, 'build', request); await f.jobs.drain();
  assert.equal(specReads, 1);
  const credentials = { get kind() { kindReads++; return kindReads === 1 ? 'pull' : 'push'; }, user: 'u', password: 'private-sentinel' };
  await assert.rejects(f.operations.dispatch({ role: 'builder' }, 'registryCredentials', credentials as never), { status: 403 });
  assert.equal(kindReads, 1);
  assert.equal((await readdir(f.root)).includes('registry-creds.json'), false);
});
