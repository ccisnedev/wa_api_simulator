import type { BaileysMediaKind, InboundMedia } from '../baileys/event-normalizer.js';
import { unwrapMessage } from '../baileys/event-normalizer.js';
import type { InboundMediaDownloader } from '../inbound/inbound-processor.js';
import type { MediaService } from './media-service.js';

/** Downloads the bytes of a Baileys media message (Baileys' downloadMediaMessage, injected for tests). */
export type BaileysMediaFetcher = (waMessage: any) => Promise<Buffer>;

export interface InboundMediaOptions {
  media: MediaService;
  fetchMedia: BaileysMediaFetcher;
  /** MEDIA_MAX_SIZE_MB in bytes. Meta's own limit for received media is 100 MB (error 131052 above it). */
  maxBytes: number;
  /** Base URL used for the `url` field of media webhooks. */
  publicBaseUrl: string;
}

const FALLBACK_MIME: Record<BaileysMediaKind, string> = {
  imageMessage: 'image/jpeg',
  videoMessage: 'video/mp4',
  ptvMessage: 'video/mp4',
  audioMessage: 'audio/ogg; codecs=opus',
  documentMessage: 'application/octet-stream',
  stickerMessage: 'image/webp',
};

/**
 * Eager download of inbound media (Meta stores received media for 7 days): the file is stored,
 * gets a media id, and the webhook carries `id`, `sha256` and a signed `url`.
 * Files above the size limit are not downloaded and are reported as `unsupported` with 131052.
 */
export function createInboundMediaDownloader(options: InboundMediaOptions): InboundMediaDownloader {
  return async (waMessage, kind): Promise<InboundMedia> => {
    const content = unwrapMessage(waMessage?.message)[kind] ?? {};
    const declaredSize = Number(content.fileLength ?? 0);
    const tooBig = (size: number): InboundMedia => ({
      ok: false,
      code: 131052,
      details: `Media file size too big (${size} bytes). Max file size we currently support: ${Math.floor(options.maxBytes / (1024 * 1024))}MB.`,
    });
    if (declaredSize > options.maxBytes) return tooBig(declaredSize);

    const buffer = await options.fetchMedia(waMessage);
    if (buffer.length > options.maxBytes) return tooBig(buffer.length);

    const mimeType = String(content.mimetype || FALLBACK_MIME[kind]);
    const filename = kind === 'documentMessage' ? (content.fileName ?? undefined) : undefined;
    const entry = options.media.store(buffer, mimeType, 'inbound', filename);
    return {
      ok: true,
      id: entry.mediaId,
      url: options.media.downloadUrl(options.publicBaseUrl, entry.mediaId),
      mimeType,
      sha256: entry.sha256,
    };
  };
}
