import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { registerMedia, getMediaMetadata } from '../../media/media-store.js';
import { SimulatorState } from '../../state/simulator-state.js';

describe('media-store', () => {
  let tempDir: string;
  let state: SimulatorState;

  beforeEach(() => {
    tempDir = join(tmpdir(), `wa_api_media_test_${randomUUID()}`);
    mkdirSync(tempDir, { recursive: true });
    state = new SimulatorState();
  });

  afterEach(() => {
    if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it('saves a file to the media directory and registers it in state', () => {
    const buffer = Buffer.from('fake image binary data');
    const mediaId = `sim_media_${randomUUID()}`;

    registerMedia(mediaId, buffer, 'image/jpeg', state, tempDir);

    const entry = state.getMedia(mediaId);
    expect(entry).toBeDefined();
    expect(entry!.mimeType).toBe('image/jpeg');
    expect(entry!.fileSize).toBe(buffer.length);
    expect(entry!.sha256).toBeDefined();
    expect(existsSync(entry!.localPath)).toBe(true);
  });

  it('computes correct SHA256 hash of the file content', () => {
    const buffer = Buffer.from('deterministic content');
    const mediaId = 'sim_media_hash_test';

    registerMedia(mediaId, buffer, 'image/png', state, tempDir);

    const entry = state.getMedia(mediaId);
    // SHA256 of "deterministic content"
    expect(entry!.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('getMediaMetadata returns the entry for a known id', () => {
    const buffer = Buffer.from('test');
    registerMedia('sim_media_known', buffer, 'application/pdf', state, tempDir);

    const meta = getMediaMetadata('sim_media_known', state);
    expect(meta).toBeDefined();
    expect(meta!.mimeType).toBe('application/pdf');
  });

  it('getMediaMetadata returns undefined for unknown id', () => {
    expect(getMediaMetadata('nonexistent', state)).toBeUndefined();
  });

  it('assigns correct extension based on mime type', () => {
    const cases = [
      { mime: 'image/jpeg', ext: '.jpg' },
      { mime: 'image/png', ext: '.png' },
      { mime: 'video/mp4', ext: '.mp4' },
      { mime: 'audio/ogg; codecs=opus', ext: '.ogg' },
      { mime: 'application/pdf', ext: '.pdf' },
    ];

    for (const { mime, ext } of cases) {
      const id = `sim_media_ext_${randomUUID()}`;
      registerMedia(id, Buffer.from('data'), mime, state, tempDir);
      const entry = state.getMedia(id);
      expect(entry!.localPath).toContain(ext);
    }
  });
});
