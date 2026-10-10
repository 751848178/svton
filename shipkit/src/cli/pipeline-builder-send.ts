import type { AgentClient } from '../client/agent-client.js';
import type { AgentOperationInput, AgentOperationOutput } from '../client/operation-contracts.js';
import { AgentTransportError } from '../client/transport-error.js';
import type { BuilderHandle } from '../providers/provider.js';
import { CliError } from './errors.js';

/** A lost acknowledgement cannot prove a paid builder is idle or its log is archived. */
export async function sendBuilderOperation<K extends 'build' | 'push'>(client: AgentClient, handle: BuilderHandle,
  operation: K, input: AgentOperationInput[K]): Promise<AgentOperationOutput[K]> {
  try { return await client.call(handle, operation, input); }
  catch (cause) {
    if (!(cause instanceof AgentTransportError) || cause.delivery !== 'delivery-unknown') throw cause;
    // Reuse the lease's existing retention gate; neither retry nor cancellation is implied.
    throw Object.assign(new CliError(cause.message, 4), { archiveIncomplete: true, builderDeliveryUnknown: true, cause });
  }
}
