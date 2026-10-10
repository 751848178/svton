import { api, apiUpload, ApiError } from '../shared/http.js';
import { DirectRef, type AgentRef } from './agent-ref.js';
import type { AgentCallOptions, AgentTransport } from './agent-transport.js';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation, SourceArtifact } from './operation-contracts.js';
import { AGENT_RESPONSE_BYTES } from './operation-policy.js';
import { captureOperationInput } from './operation-validation.js';
import { operationRequest } from './operation-request.js';
import { operationResponse } from './operation-response.js';
import { captureCallOptions, checkCallOptions, readSourceArtifact } from './source-artifact.js';
import { AgentTransportError, invalidRequest } from './transport-error.js';
export interface DirectApiPort { readonly json: typeof api; readonly upload: typeof apiUpload }
function direct(ref: AgentRef): DirectRef {
  if (ref instanceof DirectRef) return ref;
  if (ref?.kind === 'registered') throw new AgentTransportError('UNSUPPORTED_REF', 'unavailable');
  invalidRequest();
}
function safeFailure(error: unknown): never {
  if (error instanceof AgentTransportError) throw error;
  if (error instanceof ApiError) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) throw new AgentTransportError('AGENT_REJECTED', 'rejected', error.status);
    const delivery = error.delivery === 'not-delivered' ? 'definitely-not-delivered' : 'delivery-unknown';
    const code = error.reason === 'aborted' ? 'REQUEST_ABORTED' : error.reason === 'deadline' ? 'REQUEST_DEADLINE'
      : error.reason === 'limit' ? 'RESPONSE_LIMIT' : delivery === 'definitely-not-delivered' ? 'AGENT_UNAVAILABLE' : 'DELIVERY_UNKNOWN';
    throw new AgentTransportError(code, delivery);
  }
  throw new AgentTransportError('DELIVERY_UNKNOWN', 'delivery-unknown');
}
/** Explicit per-executor instance. Every request is attempted once, including maintenance. */
export class DirectAgentTransport implements AgentTransport {
  private readonly port: DirectApiPort;
  constructor(port: DirectApiPort = { json: api, upload: apiUpload }) { this.port = Object.freeze({ json: port.json, upload: port.upload }); }
  async call<K extends JsonAgentOperation>(ref: AgentRef, operation: K, input: AgentOperationInput[K], options: AgentCallOptions): Promise<AgentOperationOutput[K]> {
    try {
      const target = direct(ref); options = captureCallOptions(options);
      const frozen = captureOperationInput(operation, input), request = operationRequest(operation, frozen);
      checkCallOptions(options);
      const response = await target.withConnection(connection => this.port.json<unknown>(connection.url, connection.token,
        request.method, request.path, request.body, Math.max(1, Math.min(20000, options.deadline - Date.now())), {
          caFile: connection.caFile, deadline: options.deadline, signal: options.signal, maxResponseBytes: AGENT_RESPONSE_BYTES,
          ...(request.text ? { responseType: 'text' as const } : {}),
        }));
      return operationResponse(operation, response, frozen);
    } catch (error) { safeFailure(error); }
  }
  async uploadSource(ref: AgentRef, artifact: SourceArtifact, options: AgentCallOptions): Promise<{ id: string }> {
    try {
      const target = direct(ref); options = captureCallOptions(options);
      const bytes = await readSourceArtifact(artifact, options); checkCallOptions(options);
      const response = await target.withConnection(connection => this.port.upload(connection.url, connection.token,
        bytes, Math.max(1, Math.min(600000, options.deadline - Date.now())), {
          caFile: connection.caFile, deadline: options.deadline, signal: options.signal, maxResponseBytes: AGENT_RESPONSE_BYTES,
        }));
      return operationResponse('sourceUpload', response, artifact);
    } catch (error) { safeFailure(error); }
  }
}
