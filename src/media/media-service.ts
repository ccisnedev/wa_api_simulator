import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MediaEntry, SimulatorState } from '../state/simulator-state.js';
import { invalidParam } from '../meta/errors.js';
import type { MediaResolver, MediaType, ResolvedMedia } from '../outbound/build-message.js';
import { AsyncSendFailure } from '../outbound/build-message.js';

/**
 * Media handling with Meta's rules
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media):
 * numeric media ids, supported types and size limits, download URLs that need the bearer token and
 * expire after 5 minutes, ids that expire after 30 days (uploads) or 7 days (received media).
 */

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

/** URL lifetime of GET /{media-id} → url (Meta: 5 minutes). */
export const MEDIA_URL_TTL_MS = 5 * 60 * 1000;
export const UPLOADED_MEDIA_TTL_MS = 30 * DAY_MS;
export const INBOUND_MEDIA_TTL_MS = 7 * DAY_MS;

/** Supported media types and their size limits (Cloud API). */
export const MEDIA_LIMITS: Record<MediaType, { mimeTypes: string[]; maxBytes: number }> = {
  audio: {
    mimeTypes: ['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg'],
    maxBytes: 16 * MB,
  },
  document: {
    mimeTypes: [
      'text/plain',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/pdf',
    ],
    maxBytes: 100 * MB,
  },
  image: { mimeTypes: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 5 * MB },
  sticker: { mimeTypes: ['image/webp'], maxBytes: 500 * 1024 },
  video: { mimeTypes: ['video/3gpp', 'video/mp4'], maxBytes: 16 * MB },
};

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/aac': '.aac',
  'audio/amr': '.amr',
  'audio/mp4': '.m4a',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

/** `audio/ogg; codecs=opus` → `audio/ogg`. */
export function baseMimeType(mimeType: string): string {
  return mimeType.split(';')[0]!.trim().toLowerCase();
}

/** Media type an uploaded MIME type belongs to (image/webp counts as image; stickers accept it too). */
export function mediaTypeForMime(mimeType: string): MediaType | undefined {
  const base = baseMimeType(mimeType);
  return (['image', 'video', 'audio', 'document'] as const).find(t => MEDIA_LIMITS[t].mimeTypes.includes(base));
}

export function allSupportedMimeTypes(): string[] {
  return [...new Set(Object.values(MEDIA_LIMITS).flatMap(l => l.mimeTypes))];
}

export interface MediaServiceOptions {
  state: SimulatorState;
  mediaDir: string;
  /** Key for signing download URLs (the access token: only holders of it can mint URLs). */
  signingKey: string;
  /** Max bytes accepted when fetching a `link` (default 100 MB). */
  maxLinkBytes?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class MediaService {
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: MediaServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Stores bytes and registers them under a new numeric media id (Meta ids are numeric strings). */
  store(buffer: Buffer, mimeType: string, origin: 'inbound' | 'uploaded', filename?: string): MediaEntry {
    const { state, mediaDir } = this.options;
    if (!existsSync(mediaDir)) mkdirSync(mediaDir, { recursive: true });
    let mediaId = newMediaId();
    while (state.getMedia(mediaId)) mediaId = newMediaId();
    const localPath = join(mediaDir, `${mediaId}${EXTENSIONS[baseMimeType(mimeType)] ?? '.bin'}`);
    writeFileSync(localPath, buffer);
    const entry: MediaEntry = {
      mediaId,
      localPath,
      mimeType,
      fileSize: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      downloadedAt: this.now(),
      origin,
      ...(filename ? { filename } : {}),
    };
    state.registerMedia(entry);
    return entry;
  }

  /** Returns the entry if it exists and has not expired. */
  get(mediaId: string): MediaEntry | undefined {
    const entry = this.options.state.getMedia(mediaId);
    if (!entry) return undefined;
    if (this.isExpired(entry)) {
      this.delete(mediaId);
      return undefined;
    }
    return entry;
  }

  delete(mediaId: string): boolean {
    const entry = this.options.state.getMedia(mediaId);
    if (!entry) return false;
    this.options.state.removeMedia(mediaId);
    try { rmSync(entry.localPath, { force: true }); } catch { /* best effort */ }
    return true;
  }

  /** Removes expired media (files included). Returns the number of entries removed. */
  purgeExpired(): number {
    let removed = 0;
    for (const entry of this.options.state.listMedia()) {
      if (this.isExpired(entry) && this.delete(entry.mediaId)) removed++;
    }
    return removed;
  }

  /** Signed download URL valid for 5 minutes; downloading it still requires the bearer token. */
  downloadUrl(baseUrl: string, mediaId: string): string {
    const expires = Math.floor((this.now() + MEDIA_URL_TTL_MS) / 1000);
    return `${baseUrl.replace(/\/$/, '')}/media/download/${mediaId}?exp=${expires}&hash=${this.sign(mediaId, expires)}`;
  }

  verifyDownload(mediaId: string, exp: unknown, hash: unknown): boolean {
    const expires = Number(exp);
    if (!Number.isInteger(expires) || typeof hash !== 'string') return false;
    if (expires * 1000 < this.now()) return false;
    const expected = Buffer.from(this.sign(mediaId, expires));
    const given = Buffer.from(hash);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** MediaResolver for POST /messages: `{ id }` from the store, `{ link }` fetched over HTTP(S). */
  readonly resolve: MediaResolver = async (type, media) => {
    if (media.id) {
      const entry = this.get(String(media.id));
      if (!entry || !existsSync(entry.localPath)) {
        throw invalidParam(`Param ${type}['id'] is not a valid whatsapp business account media attachment ID`);
      }
      if (!MEDIA_LIMITS[type].mimeTypes.includes(baseMimeType(entry.mimeType))) {
        throw new AsyncSendFailure(131053, `Media upload error: media ${entry.mediaId} (${entry.mimeType}) cannot be sent as ${type}.`);
      }
      const resolved: ResolvedMedia = { buffer: readFileSync(entry.localPath), mimeType: entry.mimeType };
      if (entry.filename) resolved.filename = entry.filename;
      return resolved;
    }
    return this.fetchLink(type, String(media.link));
  };

  private async fetchLink(type: MediaType, link: string): Promise<ResolvedMedia> {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      throw invalidParam(`Param ${type}['link'] is not a valid URI.`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw invalidParam(`Param ${type}['link'] must be an HTTP(S) URL.`);
    }
    const fail = (reason: string) =>
      new AsyncSendFailure(131053, `Media upload error: unable to download ${type} from link (${reason}).`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, { signal: AbortSignal.timeout(30_000), redirect: 'follow' });
    } catch (error) {
      throw fail(error instanceof Error ? error.message : 'network error');
    }
    if (!response.ok) throw fail(`HTTP ${response.status}`);

    const limit = Math.min(MEDIA_LIMITS[type].maxBytes, this.options.maxLinkBytes ?? 100 * MB);
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > limit) throw fail(`file too large: ${declared} bytes, max ${limit}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > limit) throw fail(`file too large: ${buffer.length} bytes, max ${limit}`);

    const mimeType = baseMimeType(response.headers.get('content-type') ?? '') || 'application/octet-stream';
    if (!MEDIA_LIMITS[type].mimeTypes.includes(mimeType)) {
      throw fail(`unsupported content type ${mimeType} for ${type}`);
    }
    const filename = decodeURIComponent(url.pathname.split('/').pop() ?? '') || undefined;
    return { buffer, mimeType, ...(filename ? { filename } : {}) };
  }

  private isExpired(entry: MediaEntry): boolean {
    const ttl = entry.origin === 'uploaded' ? UPLOADED_MEDIA_TTL_MS : INBOUND_MEDIA_TTL_MS;
    return this.now() - entry.downloadedAt > ttl;
  }

  private sign(mediaId: string, expires: number): string {
    return createHmac('sha256', this.options.signingKey).update(`${mediaId}:${expires}`).digest('base64url');
  }
}

/** 15–16 digit numeric id, like Meta media ids. */
export function newMediaId(): string {
  return String(randomInt(1, 10)) + Array.from({ length: 15 }, () => randomInt(0, 10)).join('');
}
