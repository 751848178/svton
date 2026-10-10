import test from 'node:test';
import assert from 'node:assert/strict';
import { JobOperations } from '../job-operations.js';
import { jobRequestHash } from '../../shared/job-request-hash.js';
import type { Job, JobType } from '../../shared/job-protocol.js';

// Fixed digests captured from the pre-extraction algorithm, including legacy unknown JSON.
const vectors: Array<{ type: JobType; request: Record<string, unknown>; hash: string }> = [
  { type: 'build', request: { operationId: 'golden:build:api', source: { type: 'git', repo: 'https://example.invalid/repo', token: 'synthetic-secret' },
    spec: { name: 'api' }, privatePayload: 'legacy-extra', nested: { z: [3, 1, null], a: 1, omit: undefined } },
  hash: 'f96a3228d984062c40b6bdb7ff52cfedad8b44061b75289993aa922b4b3a478d' },
  { type: 'group-deploy', request: { operationId: 'golden:deploy:group', changed: {
    api: { imageRef: `registry/api@sha256:${'a'.repeat(64)}`, envFileContent: 'PRIVATE=synthetic\n' } },
    baseReleaseId: null, spec: { services: { api: { port: 3000 } } } },
  hash: '4a8a3dd89796c26ac75a40a4b94cc8fc286b229cef4f8e39db422181609a19eb' },
  { type: 'push', request: { name: 'api', tag: 'test', registry: 'example.invalid', namespace: undefined },
  hash: '7f98aefafe6479b03d29d5b9fd862639002cdc0bde9b886398f3211a4d1dfb33' },
];
test('shared job hash remains byte-identical to historical persisted operation identities', async () => {
  for (const { type, request, hash } of vectors) {
    assert.equal(jobRequestHash(type, request), hash);
    const operations = new JobOperations();
    const result = await operations.create(type, { operationId: 'compatibility-vector', request }, async identity => ({
      id: '11111111-1111-1111-1111-111111111111', type, status: 'queued',
      createdAt: '2026-10-10T00:00:00.000Z', updatedAt: '2026-10-10T00:00:00.000Z', ...identity,
    } as Job));
    assert.equal(result.requestHash, hash);
  }
});
