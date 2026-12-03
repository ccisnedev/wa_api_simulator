import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { SimulatorState } from '../../state/simulator-state.js';
import { MediaService, mediaTypeForMime } from '../../media/media-service.js';
import { createInboundMediaDownloader } from '../../media/inbound-media.js';
import { AsyncSendFailure } from '../../outbound/build-message.js';

describe('MediaService', () => {
  let dir: string;
  let state: SimulatorState;
  let now: number;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wa_api_media_svc_'));
    state = new SimulatorState();
    now = 1_700_000_000_000;
  });
  afterEach(() => {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch { /* best effort */ }
  });

  const service = (fetchImpl?: typeof fetch) =>
    new MediaService({ state, mediaDir: dir, signingKey: 'k', now: () => now, ...(fetchImpl ? { fetchImpl } : {}) });

  it('stores files with hex sha256 and numeric ids', () => {
    const entry = service().store(Buffer.from('abc'), 'audio/ogg; codecs=opus', 'inbound');
    expect(entry.mediaId).toMatch(/^\d{16}$/);
    expect(entry.sha256).toBe(createHash('sha256').update('abc').digest('hex'));
    expect(entry.localPath.endsWith('.ogg')).toBe(true);
    expect(existsSync(entry.localPath)).toBe(true);
  });

  it('purges inbound media after 7 days and uploads after 30', () => {
    const svc = service();
    const inbound = svc.store(Buffer.from('a'), 'image/jpeg', 'inbound');
    const uploaded = svc.store(Buffer.from('b'), 'image/jpeg', 'uploaded');
    now += 8 * 24 * 60 * 60 * 1000;
    expect(svc.purgeExpired()).toBe(1);
    expect(state.getMedia(inbound.mediaId)).toBeUndefined();
    expect(state.getMedia(uploaded.mediaId)).toBeDefined();
    now += 30 * 24 * 60 * 60 * 1000;
    expect(svc.purgeExpired()).toBe(1);
  });

  it('maps MIME types to media types', () => {
    expect(mediaTypeForMime('image/webp')).toBe('image');
    expect(mediaTypeForMime('audio/ogg; codecs=opus')).toBe('audio');
    expect(mediaTypeForMime('application/pdf')).toBe('document');
    expect(mediaTypeForMime('application/zip')).toBeUndefined();
  });

  describe('resolve (sending media)', () => {
    it('by id → stored bytes', async () => {
      const svc = service();
      const entry = svc.store(Buffer.from('pdf'), 'application/pdf', 'uploaded', 'r.pdf');
      await expect(svc.resolve('document', { id: entry.mediaId })).resolves.toEqual({
        buffer: Buffer.from('pdf'), mimeType: 'application/pdf', filename: 'r.pdf',
      });
    });

    it('unknown id → (#100) invalid attachment id', async () => {
      await expect(service().resolve('image', { id: '999' })).rejects.toMatchObject({ code: 100 });
    });

    it('id of the wrong kind → asynchronous 131053', async () => {
      const svc = service();
      const entry = svc.store(Buffer.from('pdf'), 'application/pdf', 'uploaded');
      await expect(svc.resolve('image', { id: entry.mediaId })).rejects.toBeInstanceOf(AsyncSendFailure);
    });

    it('by link → fetched bytes (mocked fetch, no network)', async () => {
      const fetchImpl = vi.fn(async () => new Response(Buffer.from('img'), { headers: { 'content-type': 'image/png' } }));
      const resolved = await service(fetchImpl as any).resolve('image', { link: 'https://cdn.example.com/a/logo.png' });
      expect(resolved).toEqual({ buffer: Buffer.from('img'), mimeType: 'image/png', filename: 'logo.png' });
    });

    it.each([
      ['HTTP errors', async () => new Response('nope', { status: 404 })],
      ['wrong content type', async () => new Response('x', { headers: { 'content-type': 'text/html' } })],
      ['network failures', async () => { throw new Error('ECONNREFUSED'); }],
    ])('link %s → asynchronous 131053', async (_label, impl) => {
      const error = await service(vi.fn(impl) as any).resolve('image', { link: 'https://cdn.example.com/a.png' }).catch(e => e);
      expect(error).toBeInstanceOf(AsyncSendFailure);
      expect(error.code).toBe(131053);
    });

    it('invalid link → (#100)', async () => {
      await expect(service().resolve('image', { link: 'ftp://x/y.png' })).rejects.toMatchObject({ code: 100 });
    });
  });

  describe('inbound media downloader', () => {
    it('stores the media and returns id, signed url and sha256', async () => {
      const svc = service();
      const download = createInboundMediaDownloader({
        media: svc, fetchMedia: async () => Buffer.from('voice'), maxBytes: 100, publicBaseUrl: 'http://wa.test',
      });
      const result = await download({ message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', fileLength: 5 } } }, 'audioMessage');
      expect(result).toMatchObject({ ok: true, mimeType: 'audio/ogg; codecs=opus' });
      if (!result.ok) throw new Error('expected ok');
      expect(result.url).toMatch(new RegExp(`^http://wa\\.test/media/download/${result.id}\\?exp=`));
      expect(state.getMedia(result.id)?.origin).toBe('inbound');
    });

    it('files above the limit are not downloaded → 131052', async () => {
      const fetchMedia = vi.fn(async () => Buffer.alloc(1));
      const download = createInboundMediaDownloader({ media: service(), fetchMedia, maxBytes: 10, publicBaseUrl: 'http://wa.test' });
      const result = await download({ message: { videoMessage: { fileLength: 11 } } }, 'videoMessage');
      expect(result).toMatchObject({ ok: false, code: 131052 });
      expect(fetchMedia).not.toHaveBeenCalled();
    });
  });
});
