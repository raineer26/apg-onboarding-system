/**
 * APG Onboard and APG Certify run side by side on the same computer, each on its own port: Onboard on 4310 and Certify
 * on 4320 (5180 and 5181 while developing). Each app links to the other on the same computer name. A build can point
 * elsewhere with VITE_ONBOARD_URL / VITE_CERTIFY_URL (for example when IT puts them behind other addresses).
 */
export type AppKey = 'onboard' | 'certify';

const PORTS: Record<AppKey, string[]> = {
  // Same position = the same setup (development, installed).
  onboard: ['5180', '4310'],
  certify: ['5181', '4320'],
};

const OVERRIDES: Record<AppKey, string | undefined> = {
  onboard: import.meta.env.VITE_ONBOARD_URL as string | undefined,
  certify: import.meta.env.VITE_CERTIFY_URL as string | undefined,
};

function appOrigin(app: AppKey): string {
  const override = OVERRIDES[app];
  if (override) return override.replace(/\/+$/, '');
  const { protocol, hostname, port } = window.location;
  const slot = Math.max(PORTS.onboard.indexOf(port), PORTS.certify.indexOf(port));
  if (slot < 0) return window.location.origin;
  return `${protocol}//${hostname}:${PORTS[app][slot]}`;
}

/** A page in one of the two apps, e.g. appUrl('onboard', '/interns/12'). */
export function appUrl(app: AppKey, path: string): string {
  return `${appOrigin(app)}${path.startsWith('/') ? path : `/${path}`}`;
}
