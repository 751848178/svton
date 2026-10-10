import { constants, createReadStream } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { SourceArtifact } from '../client/operation-contracts.js';
import type { AgentPorts } from '../client/agent-client.js';
import { AGENT_SOURCE_BYTES } from '../client/operation-policy.js';
import type { FrozenSource } from './source-freeze.js';
import { CliError } from './errors.js';

/** Derive the compressed-file upload identity before any provider may provision a builder. */
export async function prepareFrozenArtifact(frozen: FrozenSource, ports: AgentPorts = {}): Promise<SourceArtifact> {
  let file: FileHandle | undefined;
  const controller = new AbortController(), abort = () => controller.abort();
  const timer = setTimeout(abort, 10 * 60_000);
  ports.agentSignal?.addEventListener('abort', abort, { once: true });
  if (ports.agentSignal?.aborted) abort();
  try {
    const named = await lstat(frozen.tarball);
    if (!named.isFile() || named.isSymbolicLink() || named.nlink !== 1 || named.size < 2) throw new CliError('Frozen source artifact is invalid');
    if (named.size > AGENT_SOURCE_BYTES) throw new CliError('source tarball exceeds the Agent transport limit of 300MiB; no builder was provisioned');
    if (controller.signal.aborted) throw new CliError('Frozen source preparation was interrupted; no builder was provisioned');
    file = await open(frozen.tarball, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await file.stat();
    if (!before.isFile() || before.nlink !== 1 || before.dev !== named.dev || before.ino !== named.ino || before.size !== named.size) throw new CliError('Frozen source artifact changed');
    const hash = createHash('sha256'); let bytes = 0;
    const stream = createReadStream(frozen.tarball, { fd: file.fd, autoClose: false, highWaterMark: 131072, signal: controller.signal });
    for await (const chunk of stream) {
      bytes += (chunk as Buffer).length;
      if (bytes > before.size || bytes > AGENT_SOURCE_BYTES) { stream.destroy(); throw new CliError('Frozen source artifact changed'); }
      hash.update(chunk as Buffer);
    }
    const after = await file.stat(), current = await lstat(frozen.tarball);
    if (bytes !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
      || current.isSymbolicLink() || current.dev !== before.dev || current.ino !== before.ino) throw new CliError('Frozen source artifact changed');
    return { path: frozen.tarball, bytes, digest: `sha256:${hash.digest('hex')}` };
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('Frozen source artifact could not be prepared; no builder was provisioned');
  } finally { clearTimeout(timer); ports.agentSignal?.removeEventListener('abort', abort); await file?.close(); }
}
