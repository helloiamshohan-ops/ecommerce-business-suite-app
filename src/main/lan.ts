// LAN host: embedded HTTP server exposing the service layer over POST /rpc.
// Clients never touch the SQLite file; the host serialises all writes.
// Auth = the same session token as IPC (params._token), enforced in dispatch.
//
// TRANSPORT WARNING: this is plaintext HTTP on the local network (no TLS —
// an offline LAN app has no CA to issue certificates from, and a
// self-signed cert would train users to click through warnings). Session
// tokens and business data are visible to anyone who can sniff the LAN.
// Run it ONLY on a trusted private network (shop router, WPA2/WPA3,
// no port-forwarding, no guest Wi-Fi). lan.status surfaces this warning
// to the UI (trustedNetworkWarning) and docs/LAN_SETUP.md repeats it.
import * as http from 'node:http';
import { ApiError } from './helpers';

export type RpcHandler = (method: string, params: Record<string, unknown>, remoteAddress?: string) => Promise<unknown>;

export class LanHost {
  port: number | null = null;
  private server: http.Server | null = null;
  constructor(
    private handler: RpcHandler,
    private version = '1.0.0',
  ) {}

  start(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => { void this.handle(req, res); });
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => {
        this.server = server;
        const addr = server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : port;
        resolve(this.port);
      });
    });
  }
  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) { resolve(); return; }
      this.server.close(() => { this.server = null; this.port = null; resolve(); });
      // Drop keep-alive sockets so close() does not hang.
      this.server.closeAllConnections?.();
    });
  }
  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const send = (status: number, body: unknown): void => {
      const json = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(json) });
      res.end(json);
    };
    try {
      if (req.method === 'GET' && req.url === '/health') {
        // `app` is an internal protocol identifier, NOT user-visible:
        // it stays 'zorvian' so pre-rebrand clients can still join a
        // MERQO host (mixed-version LAN during upgrade). MERQO clients
        // accept 'zorvian' or 'merqo'; `name` carries the brand.
        send(200, { app: 'zorvian', name: 'MERQO e-Commerce Suite',
          ok: true, version: this.version, transport: 'http-plaintext' });
        return;
      }
      if (req.method !== 'POST' || req.url !== '/rpc') { send(404, { ok: false, error: 'Not found' }); return; }
      // Browser-originated requests are never legitimate RPC clients (M6):
      // require JSON (forces a CORS preflight browsers cannot pass here)
      // and reject any Origin header outright.
      if (req.headers.origin || !String(req.headers['content-type'] ?? '').includes('application/json')) {
        send(403, { ok: false, error: 'Forbidden' }); return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > 5 * 1024 * 1024) { send(413, { ok: false, error: 'Request too large' }); return; }
        chunks.push(chunk as Buffer);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        method?: string; params?: Record<string, unknown>;
      };
      if (!body.method || typeof body.method !== 'string') {
        send(400, { ok: false, error: 'method is required' }); return;
      }
      if (body.method.startsWith('lan.') || body.method === 'system.activate' ||
          body.method === 'license.parseFile' ||
          body.method === 'system.setupBusiness' || body.method === 'backup.restore' ||
          body.method === 'backup.create') {
        send(403, { ok: false, error: 'This method is only available on the host PC itself.' }); return;
      }
      const data = await this.handler(body.method, body.params ?? {}, req.socket.remoteAddress);
      send(200, { ok: true, data });
    } catch (err) {
      if (err instanceof ApiError) {
        send(200, { ok: false, error: err.message, code: err.code, matches: err.matches });
      } else {
        send(200, { ok: false, error: err instanceof Error ? err.message : 'Internal error' });
      }
    }
  }
}
