import { constants } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { HttpLifecycle, TransportError } from '../shared/http-lifecycle.js';
import type { AgentCallOptions } from './agent-transport.js';
import type { SourceArtifact } from './operation-contracts.js';
import { AGENT_SOURCE_BYTES } from './operation-policy.js';
import { AgentTransportError, invalidRequest } from './transport-error.js';
export function checkCallOptions(options: AgentCallOptions): void {
  if (!options || !Number.isSafeInteger(options.deadline) || options.deadline <= 0
    || (options.signal !== undefined && !(options.signal instanceof AbortSignal))) invalidRequest();
  if (options.signal?.aborted) throw new AgentTransportError('REQUEST_ABORTED', 'definitely-not-delivered');
  if (Date.now() >= options.deadline) throw new AgentTransportError('REQUEST_DEADLINE', 'definitely-not-delivered');
}
export function captureCallOptions(options: AgentCallOptions): AgentCallOptions {
  checkCallOptions(options); return Object.freeze({ deadline: options.deadline, signal: options.signal });
}
/** Read one bounded, immutable local gzip artifact; never accept its path as a remote opcode. */
async function readFrozenArtifact(input: SourceArtifact, options: AgentCallOptions): Promise<Uint8Array> {
  let handle: FileHandle | undefined;
  try {
    options = captureCallOptions(options); input = Object.freeze({ ...input });
    checkCallOptions(options);
    if (!input || Object.keys(input).some(key => !['path', 'digest', 'bytes'].includes(key))
      || typeof input.path !== 'string' || !path.isAbsolute(input.path) || typeof input.digest !== 'string'
      || !/^sha256:[0-9a-f]{64}$/.test(input.digest) || !Number.isSafeInteger(input.bytes)
      || input.bytes < 2 || input.bytes > AGENT_SOURCE_BYTES) invalidRequest();
    const named = await lstat(input.path); checkCallOptions(options);
    if (!named.isFile() || named.isSymbolicLink() || named.nlink !== 1 || named.size !== input.bytes) invalidRequest();
    handle = await open(input.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await handle.stat(); checkCallOptions(options);
    if (!before.isFile() || before.nlink !== 1 || before.dev !== named.dev || before.ino !== named.ino || before.size !== input.bytes) invalidRequest();
    const bytes = Buffer.alloc(input.bytes), hash = createHash('sha256'); let offset = 0;
    while (offset < bytes.length) {
      checkCallOptions(options);
      const read = await handle.read(bytes, offset, Math.min(131072, bytes.length - offset), offset);
      checkCallOptions(options);
      if (!read.bytesRead) invalidRequest();
      hash.update(bytes.subarray(offset, offset + read.bytesRead)); offset += read.bytesRead;
    }
    const extra = await handle.read(Buffer.alloc(1), 0, 1, offset), after = await handle.stat(), current = await lstat(input.path);
    checkCallOptions(options);
    if (extra.bytesRead || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
      || after.nlink !== 1 || current.isSymbolicLink() || current.dev !== before.dev || current.ino !== before.ino
      || bytes[0] !== 0x1f || bytes[1] !== 0x8b || `sha256:${hash.digest('hex')}` !== input.digest) invalidRequest();
    return bytes;
  } catch (error) {
    if (error instanceof AgentTransportError) throw error;
    return invalidRequest();
  } finally { await handle?.close(); }
}
export async function readSourceArtifact(input: SourceArtifact, options: AgentCallOptions): Promise<Uint8Array> {
  options = captureCallOptions(options);
  const lifetime = new HttpLifecycle(options.deadline, options.signal);
  try { return await lifetime.wait(readFrozenArtifact(input, options)); }
  catch (error) {
    if (error instanceof AgentTransportError) throw error;
    if (error instanceof TransportError && ['aborted', 'deadline'].includes(error.reason)) {
      throw new AgentTransportError(error.reason === 'aborted' ? 'REQUEST_ABORTED' : 'REQUEST_DEADLINE', 'definitely-not-delivered');
    }
    return invalidRequest();
  } finally { lifetime.dispose(); }
}
