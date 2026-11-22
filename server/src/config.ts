import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The repository root (server/src → ../..). */
export const ROOT_DIR = path.resolve(here, '..', '..');

export interface ServerConfig {
  port: number;
  host: string;
  /** Holds app.db and uploads/. Back this folder up; it is the whole system's data. */
  dataDir: string;
  /** Built client (client/dist), served in production. */
  clientDir: string;
  templatesDir: string;
  /** Set when the system is served over HTTPS so the session cookie is marked Secure. */
  secureCookies: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: Number(env.APG_PORT ?? 4310),
    host: env.APG_HOST ?? '0.0.0.0',
    dataDir: path.resolve(env.APG_DATA_DIR ?? path.join(ROOT_DIR, 'data')),
    clientDir: path.join(ROOT_DIR, 'client', 'dist'),
    templatesDir: path.join(ROOT_DIR, 'server', 'certificate-templates'),
    secureCookies: env.APG_SECURE_COOKIES === '1',
  };
}

export const SESSION_HOURS = 12;
export const LINK_DEFAULT_DAYS = 14;
export const LINK_MAX_DAYS = 60;
