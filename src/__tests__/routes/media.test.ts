import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import express from 'express';
import { SimulatorState } from '../../state/simulator-state.js';
import { MediaService } from '../../media/media-service.js';
import { createMediaRouter } from '../../routes/media.route.js';

const TOKEN = 'sim_access_token';

async function call(app: express.Application, path: string, init: RequestInit & { token?: string | null } = {}) {
  const { token = TOKEN, ...rest } = init;
  return new Promise<{ status: number; headers: Headers; body: any; raw: Buffer }>((resolve, reject) => {
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      const url = path.startsWith('http') ? path.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${port}`) : `http://127.0.0.1:${port}${path}`;
      fetch(url, { ...rest, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(rest.headers ?? {}) } })
        .then(async (res) => {
          const raw = Buffer.from(await res.arrayBuffer());
          let body: any;
          try { body = JSON.parse(raw.toString()); } catch { body = raw; }
          server.close();
          resolve({ status: res.status, headers: res.headers, body, raw });
        })
        .catch((err) => { server.close(); reject(err); });
    });
  });
}

function upload(fields: Record<string, string | Blob>, filename = 'photo.jpg') {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === 'string') form.append(k, v); else form.append(k, v, filename);
  }
  return form;
}

describe('media routes', () => {
  let tempDir: string;
  let state: SimulatorState;
  let media: MediaService;
  let now: number;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'wa_api_media_route_'));
    state = new SimulatorState();
    now = 1_700_000_000_000;
    media = new MediaService({ state, mediaDir: tempDir, signingKey: TOKEN, now: () => now });
  });

  afterEach(() => {
    // Windows may hold the served file briefly after the response ends: best-effort cleanup.
    try {
      if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch { /* OS temp cleanup */ }
  });

  function buildApp() {
    const app = express();
    app.use('/', createMediaRouter({ accessToken: TOKEN, phoneNumberId: 'pnid', media, publicBaseUrl: 'http://wa.test' }));
    return app;
  }

  describe('POST /{phone-number-id}/media', () => {
    it('stores the file and answers { id } with a numeric media id', async () => {
      const { status, body } = await call(buildApp(), '/pnid/media', {
        method: 'POST',
        body: upload({ messaging_product: 'whatsapp', type: 'image/jpeg', file: new Blob([Buffer.from('jpeg bytes')], { type: 'image/jpeg' }) }),
      });
      expect(status).toBe(200);
      expect(body).toEqual({ id: expect.stringMatching(/^\d{16}$/) });
      const entry = state.getMedia(body.id)!;
      expect(entry).toMatchObject({ mimeType: 'image/jpeg', fileSize: 10, origin: 'uploaded', filename: 'photo.jpg' });
    });

    it.each([
      ['messaging_product', { type: 'image/jpeg', file: new Blob(['x'], { type: 'image/jpeg' }) }],
      ['file', { messaging_product: 'whatsapp', type: 'image/jpeg' }],
    ])('answers (#100) when %s is missing', async (param, fields) => {
      const { status, body } = await call(buildApp(), '/pnid/media', { method: 'POST', body: upload(fields as any) });
      expect(status).toBe(400);
      expect(body.error.message).toBe(`(#100) The parameter ${param} is required.`);
    });

    it('rejects unsupported types and files above the type limit', async () => {
      const bad = await call(buildApp(), '/pnid/media', {
        method: 'POST',
        body: upload({ messaging_product: 'whatsapp', type: 'application/zip', file: new Blob(['x']) }),
      });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe(100);

      const big = await call(buildApp(), '/pnid/media', {
        method: 'POST',
        body: upload({ messaging_product: 'whatsapp', type: 'image/png', file: new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)]) }),
      });
      expect(big.status).toBe(400);
      expect(big.body.error.error_data.details).toMatch(/too large/);
    });

    it('requires the token and the right phone number id', async () => {
      expect((await call(buildApp(), '/pnid/media', { method: 'POST', token: null })).body.error.code).toBe(190);
      expect((await call(buildApp(), '/other/media', {
        method: 'POST',
        body: upload({ messaging_product: 'whatsapp', file: new Blob(['x'], { type: 'image/jpeg' }) }),
      })).body.error.type).toBe('GraphMethodException');
    });
  });

  describe('GET /{media-id} and download', () => {
    it('returns Meta metadata with a signed URL that downloads with the bearer token', async () => {
      const entry = media.store(Buffer.from('fake jpg binary'), 'image/jpeg', 'inbound');
      const app = buildApp();

      const { status, body } = await call(app, `/${entry.mediaId}?phone_number_id=pnid`);
      expect(status).toBe(200);
      expect(body).toEqual({
        messaging_product: 'whatsapp',
        url: expect.stringMatching(new RegExp(`^http://wa\\.test/media/download/${entry.mediaId}\\?exp=\\d+&hash=`)),
        mime_type: 'image/jpeg',
        sha256: entry.sha256,
        file_size: 15,
        id: entry.mediaId,
      });

      const download = await call(app, body.url);
      expect(download.status).toBe(200);
      expect(download.headers.get('content-type')).toBe('image/jpeg');
      expect(download.raw.toString()).toBe('fake jpg binary');

      expect((await call(app, body.url, { token: null })).status).toBe(401);
    });

    it('download URLs expire after 5 minutes and cannot be forged (404, like Meta)', async () => {
      const entry = media.store(Buffer.from('x'), 'image/jpeg', 'inbound');
      const app = buildApp();
      const { body } = await call(app, `/${entry.mediaId}`);

      expect((await call(app, body.url.replace(/hash=[^&]+/, 'hash=forged'))).status).toBe(404);
      expect((await call(app, `/media/download/${entry.mediaId}`)).status).toBe(404);
      now += 5 * 60 * 1000 + 1000;
      expect((await call(app, body.url)).status).toBe(404);
    });

    it('unknown or expired media ids answer the Graph unknown-object error', async () => {
      const app = buildApp();
      const unknown = await call(app, '/1234567890123456');
      expect(unknown.status).toBe(400);
      expect(unknown.body.error.code).toBe(100);

      const entry = media.store(Buffer.from('x'), 'image/jpeg', 'inbound');
      now += 7 * 24 * 60 * 60 * 1000 + 1;
      expect((await call(app, `/${entry.mediaId}`)).body.error.code).toBe(100);
      expect(state.getMedia(entry.mediaId)).toBeUndefined();
    });

    it('rejects a phone_number_id that is not ours', async () => {
      const entry = media.store(Buffer.from('x'), 'image/jpeg', 'inbound');
      expect((await call(buildApp(), `/${entry.mediaId}?phone_number_id=other`)).body.error.code).toBe(100);
    });
  });

  describe('DELETE /{media-id}', () => {
    it('deletes the media and answers { success: true }', async () => {
      const entry = media.store(Buffer.from('x'), 'image/jpeg', 'uploaded');
      const app = buildApp();
      const { status, body } = await call(app, `/${entry.mediaId}`, { method: 'DELETE' });
      expect(status).toBe(200);
      expect(body).toEqual({ success: true });
      expect(existsSync(entry.localPath)).toBe(false);
      expect((await call(app, `/${entry.mediaId}`, { method: 'DELETE' })).body.error.code).toBe(100);
    });
  });
});
