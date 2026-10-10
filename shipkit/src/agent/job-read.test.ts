import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AgentRole, Job, JobType } from '../shared/types.js';
import { HttpFail } from './http-fail.js';
import { jobReadRole, readJob } from './job-read.js';

const roles: AgentRole[] = ['builder', 'runtime', 'both'];
const kinds: JobType[] = ['build', 'push', 'group-deploy', 'group-rollback', 'verify'];
for (const machine of roles) for (const caller of roles) {
  test(`Job reads use actual ${machine} and caller ${caller} role intersection`, () => {
    for (const type of kinds) {
      const job: Job = { id: randomUUID(), type, status: 'succeeded', createdAt: '', updatedAt: '' };
      const effective = machine === 'both' ? caller : caller === 'both' || caller === machine ? machine : null;
      const required = type === 'verify' ? 'both' : type === 'build' || type === 'push' ? 'builder' : 'runtime';
      const permitted = effective && (effective === 'both' || required === 'both' || effective === required);
      const store = { get: (id: string) => id === job.id ? job : null };
      if (permitted) assert.equal(readJob(store, job.id, machine, caller), job);
      else assert.throws(() => readJob(store, job.id, machine, caller),
        (error: unknown) => error instanceof HttpFail && error.status === 403 && error.code === 'wrong_role');
    }
  });
}
test('missing or malformed role context is rejected before looking up any Job', () => {
  let reads = 0;
  const store = { get: () => { reads++; return null; } };
  for (const caller of [undefined, 'bad-private-role' as AgentRole]) {
    assert.throws(() => readJob(store, randomUUID(), 'both', caller),
      (error: unknown) => error instanceof HttpFail && error.status === 403 && !error.message.includes('private'));
  }
  assert.throws(() => jobReadRole('bad-private-role' as AgentRole, 'both'), HttpFail);
  assert.equal(reads, 0);
});
test('malformed and unknown UUIDs produce a fixed error without reflecting the input', () => {
  let reads = 0;
  const store = { get: () => { reads++; return null; } };
  for (const id of ['private-job-secret', '-'.repeat(36), `${randomUUID()}\n`, randomUUID()]) {
    assert.throws(() => readJob(store, id, 'both', 'both'), (error: unknown) =>
      error instanceof HttpFail && error.status === 404 && error.code === 'job_not_found'
      && error.message === 'job does not exist' && !error.message.includes(id));
  }
  assert.equal(reads, 1, 'invalid UUIDs never reach the Job store');
});
