import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The repository root (certify/src → ../..). */
export const ROOT_DIR = path.resolve(here, '..', '..');

export interface CertifyConfig {
  port: number;
  host: string;
  /** Holds certify.db and uploads/ (issued PDFs, signature pictures). Back this folder up. */
  dataDir: string;
  /** Built screens (client/dist-certify), served in production. */
  clientDir: string;
  templatesDir: string;
  /** Where APG Onboard's server answers, from this computer (the bridge and HR sign-in go there). */
  onboardUrl: string;
  /** The app key Onboard expects on the bridge. Read when first needed, since Onboard makes it on its first start. */
  bridgeKey: () => string;
  secureCookies: boolean;
}

/**
 * The app key: APG_BRIDGE_KEY when set, otherwise the file Onboard keeps it in (data/bridge.key by default, or
 * APG_BRIDGE_KEY_FILE). Never sent to browsers.
 */
function bridgeKeyReader(env: NodeJS.ProcessEnv): () => string {
  let cached = env.APG_BRIDGE_KEY?.trim() ?? '';
  const file = path.resolve(env.APG_BRIDGE_KEY_FILE ?? path.join(ROOT_DIR, 'data', 'bridge.key'));
  return () => {
    if (cached) return cached;
    try {
      cached = fs.readFileSync(file, 'utf8').trim();
    } catch {
      cached = '';
    }
    return cached;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CertifyConfig {
  return {
    port: Number(env.APG_CERTIFY_PORT ?? 4320),
    host: env.APG_CERTIFY_HOST ?? env.APG_HOST ?? '0.0.0.0',
    dataDir: path.resolve(env.APG_CERTIFY_DATA_DIR ?? path.join(ROOT_DIR, 'data', 'certify')),
    clientDir: path.join(ROOT_DIR, 'client', 'dist-certify'),
    templatesDir: path.join(ROOT_DIR, 'certify', 'certificate-templates'),
    onboardUrl: (env.APG_ONBOARD_URL ?? `http://127.0.0.1:${env.APG_PORT ?? 4310}`).replace(/\/+$/, ''),
    bridgeKey: bridgeKeyReader(env),
    secureCookies: env.APG_SECURE_COOKIES === '1',
  };
}
