import 'dotenv/config';

/**
 * Validated environment configuration for the WhatsApp API Simulator.
 * Loaded once at startup — fails fast if required variables are missing.
 */
export interface SimulatorConfig {
  port: number;
  phoneNumber: string;
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  callbackUrl: string | undefined;
  verifyToken: string | undefined;
  appSecret: string | undefined;
  mediaDir: string;
  mediaMaxSizeMb: number;
  /** Optional JSON file with extra message templates (Meta template format). */
  templatesFile: string | undefined;
  /** Public base URL of wa_api, used in media download URLs (default http://localhost:PORT). */
  publicBaseUrl: string | undefined;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/**
 * Reads and validates all environment variables.
 * Throws immediately if a required variable is absent.
 */
export function loadConfig(): SimulatorConfig {
  return {
    port: parseInt(process.env['PORT'] ?? '3001', 10),
    phoneNumber: requireEnv('PHONE_NUMBER'),
    phoneNumberId: requireEnv('PHONE_NUMBER_ID'),
    wabaId: requireEnv('WABA_ID'),
    accessToken: requireEnv('ACCESS_TOKEN'),
    callbackUrl: process.env['CALLBACK_URL'] || undefined,
    verifyToken: process.env['VERIFY_TOKEN'] || undefined,
    appSecret: process.env['APP_SECRET'] || undefined,
    mediaDir: process.env['MEDIA_DIR'] ?? './media',
    mediaMaxSizeMb: parseInt(process.env['MEDIA_MAX_SIZE_MB'] ?? '100', 10),
    templatesFile: process.env['TEMPLATES_FILE'] || undefined,
    publicBaseUrl: process.env['PUBLIC_BASE_URL']?.replace(/\/$/, '') || undefined,
  };
}
