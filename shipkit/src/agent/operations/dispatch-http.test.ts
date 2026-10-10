import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInput, dispatchFixture, builds, groupInput, reloadJobs, createAgentOperations } from './dispatch.fixture.js';

test('typed and real HTTP share durable acceptance; closed DTO rejects legacy extras while HTTP preserves their hash', async t => {
  const f = await dispatchFixture(t);
  const count = builds.length;
  const accepted = await f.operations.dispatch({ role: 'builder' }, 'build', buildInput);
  const http = await f.request('/api/build', buildInput, await f.paired('builder'));
  assert.equal(http.status, 202); assert.equal(http.body.jobId, accepted.jobId);
  await f.jobs.drain(); assert.equal(builds.length, count + 1);
  const original = await f.operations.dispatch({ role: 'builder' }, 'getJob', { jobId: accepted.jobId });
  const read = await f.request(`/api/jobs/${accepted.jobId}`, undefined, await f.paired('builder'));
  assert.deepEqual(read.body, original);
  original.status = 'failed';
  assert.equal(f.jobs.get(accepted.jobId)!.status, 'succeeded', 'typed replies must not mutate the live job');
  const extra = { ...buildInput, operationId: 'legacy:build:api', privatePayload: 'secret-sentinel' };
  await assert.rejects(f.operations.dispatch({ role: 'builder' }, 'build', extra), { status: 400 });
  const first = await f.request('/api/build', extra);
  assert.equal(first.status, 202);
  assert.equal((await f.request('/api/build', extra)).body.jobId, first.body.jobId);
  const conflict = await f.request('/api/build', { ...extra, payloadChanged: true });
  assert.equal(conflict.status, 409); assert.doesNotMatch(JSON.stringify(conflict.body), /secret-sentinel/);
  assert.doesNotMatch(JSON.stringify(await f.operations.dispatch({ role: 'builder' }, 'listJobs', {})), /secret-sentinel/);
  await f.jobs.drain();
  const restarted = createAgentOperations({ ...f.deps, jobs: await reloadJobs(f.root) });
  const beforeRestart = builds.length;
  assert.equal((await restarted.dispatch({ role: 'builder' }, 'build', buildInput)).jobId, accepted.jobId);
  assert.equal(builds.length, beforeRestart, 'persisted acceptance does not run again');
});

test('actual machine and paired credential intersection blocks every write before Docker or Job creation', async t => {
  for (const role of ['builder', 'runtime'] as const) {
    const f = await dispatchFixture(t, role);
    const wrong = role === 'builder' ? 'runtime' : 'builder';
    const token = await f.paired(wrong);
    const endpoint = wrong === 'builder' ? '/api/build' : '/api/deploy-group';
    const input = wrong === 'builder' ? buildInput : groupInput;
    const response = await f.request(endpoint, input, token);
    assert.equal(response.status, 403); assert.equal(f.jobs.list().length, 0);
    const status = await f.request('/api/status', undefined, token);
    assert.equal(status.status, 403);
    const own = await f.request('/api/status');
    assert.equal((own.body.auth as { role: string }).role, role);
    if (role === 'builder') assert.equal(own.body.apps, undefined);
  }
});

test('group domain constraints and invalid known fields reject identically through typed and HTTP entry points', async t => {
  const f = await dispatchFixture(t);
  const invalid = { ...groupInput, changed: { api: { ...groupInput.changed.api, envFileContent: 123 } } };
  await assert.rejects(f.operations.dispatch({ role: 'runtime' }, 'deployGroup', invalid as never), { status: 400 });
  const response = await f.request('/api/deploy-group', invalid);
  assert.equal(response.status, 400); assert.equal(f.jobs.list().length, 0);
  await assert.rejects(f.operations.dispatch({ role: 'runtime' }, 'registryVerifyPull', {
    registry: 'example.invalid', ref: 'example.invalid/api', digest: 'secret-invalid-digest',
  }), error => { assert.doesNotMatch(String(error), /secret-invalid-digest/); return (error as { status: number }).status === 400; });
  const badDigest = await f.request('/api/verify/registry', {
    mode: 'pull', registry: 'example.invalid', ref: 'example.invalid/api', digest: 'secret-invalid-digest',
  });
  assert.equal(badDigest.status, 400); assert.doesNotMatch(JSON.stringify(badDigest.body), /secret-invalid-digest/);
});

test('typed reads and cancellation match real HTTP and preserve the role-scoped durable journal', async t => {
  const f = await dispatchFixture(t);
  const accepted = await f.operations.dispatch({ role: 'runtime' }, 'deployGroup', groupInput);
  await f.jobs.drain();
  const rt = await f.paired('runtime'), bt = await f.paired('builder');
  const input = { jobId: accepted.jobId };
  const directEvents = await f.operations.dispatch({ role: 'runtime' }, 'events', input);
  assert.deepEqual((await f.request(`/api/jobs/${input.jobId}/events`, undefined, rt)).body, directEvents);
  const directPage = await f.operations.dispatch({ role: 'runtime' }, 'logPage', input);
  assert.deepEqual((await f.request(`/api/jobs/${input.jobId}/log?offset=0`, undefined, rt)).body, directPage);
  const directCancel = await f.operations.dispatch({ role: 'runtime' }, 'cancelJob', input);
  const httpCancel = await f.request(`/api/jobs/${input.jobId}/cancel`, {}, rt);
  assert.equal(httpCancel.status, 200); assert.deepEqual(httpCancel.body, directCancel);
  for (const operation of ['getJob', 'logTail', 'logPage', 'events', 'cancelJob'] as const) {
    await assert.rejects(f.operations.dispatch({ role: 'builder' }, operation, input), { status: 403 });
  }
  assert.equal((await f.request(`/api/jobs/${input.jobId}/cancel`, {}, bt)).status, 403);
});
