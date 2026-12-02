import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { SimulatorState } from '../state/simulator-state.js';

/** Maps common MIME types to file extensions for local storage. */
const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'audio/ogg; codecs=opus': '.ogg',
  'audio/mpeg': '.mp3',
  'application/pdf': '.pdf',
};

function extensionForMime(mimeType: string): string {
  return MIME_TO_EXT[mimeType] ?? '.bin';
}

/**
 * Persists a media binary to the local filesystem and registers it in SimulatorState.
 * Called eagerly when Baileys receives a media message (ADR-S03 — eager download).
 */
export function registerMedia(
  mediaId: string,
  buffer: Buffer,
  mimeType: string,
  state: SimulatorState,
  mediaDir: string,
): void {
  if (!existsSync(mediaDir)) {
    mkdirSync(mediaDir, { recursive: true });
  }

  const ext = extensionForMime(mimeType);
  const localPath = join(mediaDir, `${mediaId}${ext}`);
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  writeFileSync(localPath, buffer);

  state.registerMedia({
    mediaId,
    localPath,
    mimeType,
    fileSize: buffer.length,
    sha256,
    downloadedAt: Date.now(),
  });
}

/** Retrieves metadata for a previously-registered media file. */
export function getMediaMetadata(mediaId: string, state: SimulatorState) {
  return state.getMedia(mediaId);
}
