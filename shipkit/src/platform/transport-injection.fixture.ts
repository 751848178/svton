import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DirectRef, type AgentRef } from '../client/agent-ref.js';
import type { AgentCallOptions, AgentTransport } from '../client/agent-transport.js';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation, SourceArtifact } from '../client/operation-contracts.js';
import { operationResponse } from '../client/operation-response.js';
import { AgentTransportError } from '../client/transport-error.js';
import type { Job } from '../shared/types.js';
import type { GroupStateView } from '../shared/group-protocol.js';
import type { PrivateProjectSnapshot } from './private-snapshot.js';

const sha = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
const capabilities = ['build', 'push', 'deploy', 'deployment-identity-v1', 'multi-service-v2', 'group-baseline-v1', 'jobs-events-v1',
  'jobs-log-cursor-v1', 'jobs-cooperative-cancel-v1', 'jobs-operation-v1', 'group-config-ref-v1'];

/** Typed external port fixture; the platform, pipelines, polling and archive logic remain real. */
export class RecordingAgent implements AgentTransport {
  readonly calls: Array<{ operation: JsonAgentOperation; input: unknown; options: AgentCallOptions }> = [];
  readonly jobs = new Map<string, Job>();
  readonly target: { url: string; token: string };
  readonly state: GroupStateView;
  loseDeployResponse = false;
  abortOnDeployPoll?: AbortController;
  constructor(readonly name: string) {
    this.target = { url: `http://127.0.0.1:${name === 'one' ? 1 : 2}`, token: `fixture-${name}-token` };
    this.state = { schemaVersion: 2, app: `app-${name}`, current: null, services: {} };
  }
  async call<K extends JsonAgentOperation>(ref: AgentRef, operation: K, input: AgentOperationInput[K], options: AgentCallOptions): Promise<AgentOperationOutput[K]> {
    assert(ref instanceof DirectRef);
    ref.withConnection(target => assert.deepEqual(target, this.target));
    assert(options.deadline > Date.now());
    this.calls.push({ operation, input: structuredClone(input), options });
    let response: unknown;
    switch (operation) {
      case 'status': response = { role: 'both', version: 'fixture', workRoot: '/fixture', docker: true,
        auth: { role: 'both', capabilities } }; break;
      case 'groupState': response = structuredClone(this.state); break;
      case 'groupHistory': response = { ...this.state, items: [] }; break;
      case 'listJobs': response = { jobs: [...this.jobs.values()].filter(job => job.operationId?.startsWith((input as AgentOperationInput['listJobs']).operationPrefix ?? '')) }; break;
      case 'getJob': {
        const job = this.jobs.get((input as AgentOperationInput['getJob']).jobId);
        if (job?.type === 'group-deploy' && this.abortOnDeployPoll) {
          this.abortOnDeployPoll.abort(); throw new AgentTransportError('REQUEST_ABORTED', 'delivery-unknown');
        }
        response = job; break;
      }
      case 'logPage': response = { text: '', nextOffset: 0, totalBytes: 0, complete: true }; break;
      case 'events': response = { events: [], nextSeq: 0, complete: true }; break;
      case 'logTail': response = ''; break;
      case 'cancelJob': throw new AgentTransportError('AGENT_REJECTED', 'rejected', 409);
      case 'build': case 'push': case 'deployGroup': {
        const id = randomUUID();
        const result = operation === 'build' ? { tag: 'fixture-tag', sha, arch: 'linux/amd64' }
          : operation === 'push' ? { imageRef: `registry.invalid/test/api:fixture`, digest }
            : { app: this.state.app, releaseId: `release-${this.jobs.size}`, previousReleaseId: this.state.current,
              changedServices: ['api'], inheritedServices: [], changedRefs: { api: `registry.invalid/test/api@${digest}` }, verification: 'passed' };
        this.jobs.set(id, { id, type: operation === 'deployGroup' ? 'group-deploy' : operation,
          operationId: (input as { operationId?: string }).operationId, status: 'succeeded', createdAt: '', updatedAt: '', result });
        if (operation === 'deployGroup') {
          const changed = (input as AgentOperationInput['deployGroup']).changed.api!;
          this.state.current = (result as { releaseId: string }).releaseId;
          this.state.services.api = { imageRef: changed.imageRef, hasEnv: false, spec: {}, source: changed.source };
          if (this.loseDeployResponse) throw new AgentTransportError('DELIVERY_UNKNOWN', 'delivery-unknown');
        }
        response = { jobId: id }; break;
      }
      default: throw new Error(`Unexpected fixture operation ${operation}`);
    }
    return operationResponse(operation, response, input);
  }
  async uploadSource(_ref: AgentRef, _artifact: SourceArtifact, _options: AgentCallOptions): Promise<{ id: string }> {
    throw new Error('Git executor must not upload a local source artifact');
  }
  snapshot(rootPath: string): PrivateProjectSnapshot {
    return { rootPath, configPath: path.join(rootPath, `${this.name}.yaml`), configDigest: createHash('sha256').update('fixture: config\n').digest('hex'),
      config: { source: { repo: 'https://example.invalid/fixture.git', ref: sha },
      registry: { url: 'registry.invalid', namespace: 'test' }, builder: { mode: 'static', static: this.target },
      runtime: { targets: { test: this.target } } }, spec: { schemaVersion: 2, name: this.state.app, services: { api: {} } },
      runtime: { ...this.target, via: 'plaintext' }, identity: `fixture-${this.name}`, targetKey: 'test',
      gitRef: sha, envFiles: {}, redactionValues: [] };
  }
}
