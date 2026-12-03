import { describe, it, expect, vi, afterEach } from 'vitest';
import { createApp } from '../app.js';
import type { DashboardSession } from '../routes/dashboard.route.js';
import { SimulatorState } from '../state/simulator-state.js';

function createMockSession(): DashboardSession {
  return {
    isConnected: () => true,
    phoneNumber: () => '51999000000',
    currentQR: () => undefined,
    disconnect: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
    getDashboardStatus: () => 'connected',
    getStatusMessage: () => '',
    asStatusProvider: () => ({ isConnected: () => true, phoneNumber: () => '51999000000' }),
    asGateway: () => ({
      send: vi.fn(async (waId: string) => ({ remoteJid: `${waId}@s.whatsapp.net`, id: '3EB0AAAA', fromMe: true })),
      markRead: vi.fn(async () => {}),
      sendTyping: vi.fn(async () => {}),
    }),
  } as any;
}

async function injectGet(app: any, path: string) {
  const { createServer } = await import('node:http');
  return new Promise<{ status: number; body: any; headers: Record<string, string> }>((resolve, reject) => {
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      fetch(`http://127.0.0.1:${addr.port}${path}`)
        .then(async (res) => {
          const ct = res.headers.get('content-type') ?? '';
          const body = ct.includes('json') ? await res.json() : await res.text();
          server.close();
          resolve({ status: res.status, body, headers: Object.fromEntries(res.headers.entries()) });
        })
        .catch((err) => { server.close(); reject(err); });
    });
  });
}

describe('createApp', () => {
  const config = {
    port: 3001,
    phoneNumber: '51999000000',
    phoneNumberId: '123456',
    wabaId: '789012',
    accessToken: 'test_token',
    callbackUrl: 'http://localhost:4000/webhook',
    verifyToken: 'test_verify',
    appSecret: 'test_secret',
    mediaDir: './test_media',
    mediaMaxSizeMb: 100,
    templatesFile: undefined,
    publicBaseUrl: undefined,
  };

  it('responds to GET /health', async () => {
    const state = new SimulatorState();
    const session = createMockSession();
    const app = createApp(config, state, session);

    const { status, body } = await injectGet(app, '/health');
    expect(status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.session).toBe('connected');
  });

  it('responds to GET /dashboard with HTML', async () => {
    const state = new SimulatorState();
    const session = createMockSession();
    const app = createApp(config, state, session);

    const { status, headers } = await injectGet(app, '/dashboard');
    expect(status).toBe(200);
    expect(headers['content-type']).toMatch(/html/);
  });

  it('responds to GET /webhook with hub.challenge verification', async () => {
    const state = new SimulatorState();
    const session = createMockSession();
    const app = createApp(config, state, session);

    const { status, body } = await injectGet(
      app,
      '/webhook?hub.mode=subscribe&hub.verify_token=test_verify&hub.challenge=challenge_ok',
    );
    expect(status).toBe(200);
    expect(body).toBe('challenge_ok');
  });

  it('responds to GET /api/session/status', async () => {
    const state = new SimulatorState();
    const session = createMockSession();
    const app = createApp(config, state, session);

    const { status, body } = await injectGet(app, '/api/session/status');
    expect(status).toBe(200);
    expect(body.status).toBe('connected');
  });

  describe('Graph API version prefix', () => {
    async function request(app: any, path: string, init: RequestInit = {}) {
      const { createServer } = await import('node:http');
      return new Promise<{ status: number; body: any }>((resolve, reject) => {
        const server = createServer(app);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as { port: number };
          fetch(`http://127.0.0.1:${addr.port}${path}`, init)
            .then(async (res) => {
              const text = await res.text();
              let body: any = text;
              try { body = JSON.parse(text); } catch { /* not json */ }
              server.close();
              resolve({ status: res.status, body });
            })
            .catch((err) => { server.close(); reject(err); });
        });
      });
    }

    const auth = { Authorization: 'Bearer test_token' };

    it.each(['/v27.0/789012/message_templates', '/v19.0/789012/message_templates', '/789012/message_templates'])(
      'routes %s to the templates endpoint',
      async (path) => {
        const app = createApp(config, new SimulatorState(), createMockSession());
        const { status, body } = await request(app, path, { headers: auth });
        expect(status).toBe(200);
        expect(body.data).toBeDefined();
      },
    );

    it('accepts POST /vNN.N/{phone-number-id}/messages', async () => {
      const state = new SimulatorState();
      state.recordInbound('51999000001', Date.now());
      const app = createApp(config, state, createMockSession());
      const { status, body } = await request(app, '/v27.0/123456/messages', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: '51999000001', type: 'text', text: { body: 'hi' } }),
      });
      expect(status).toBe(200);
      expect(body.messaging_product).toBe('whatsapp');
    });

    it('answers a Graph-shaped error for malformed JSON bodies', async () => {
      const app = createApp(config, new SimulatorState(), createMockSession());
      const { status, body } = await request(app, '/v27.0/123456/messages', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: '{not json',
      });
      expect(status).toBe(400);
      expect(body.error.code).toBe(100);
    });

    it('answers a Graph-shaped error for unknown paths', async () => {
      const app = createApp(config, new SimulatorState(), createMockSession());
      const { status, body } = await request(app, '/v27.0/a/b/c', { method: 'POST', headers: auth });
      expect(status).toBe(400);
      expect(body.error.code).toBe(100);
      expect(body.error.type).toBe('GraphMethodException');
    });
  });
});
