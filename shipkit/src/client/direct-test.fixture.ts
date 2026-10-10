import { createServer, type RequestListener } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
export async function directHttpFixture(listener: RequestListener) {
  const server = createServer(listener); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }) };
}
export async function directTlsFixture(listener: RequestListener) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shipkit-direct-tls-')); await chmod(directory, 0o700);
  const key = path.join(directory, 'fixture.key'), caFile = path.join(directory, 'fixture.pem');
  const generated = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', caFile, '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore', timeout: 15000 });
  if (generated.status !== 0) { await rm(directory, { recursive: true, force: true }); throw new Error('Fixture certificate generation failed'); }
  await chmod(key, 0o600); await chmod(caFile, 0o600);
  const server = createTlsServer({ key: await readFile(key), cert: await readFile(caFile) }, listener);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { directory, caFile, server, url: `https://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: async () => { await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
      await rm(directory, { recursive: true, force: true }); } };
}
