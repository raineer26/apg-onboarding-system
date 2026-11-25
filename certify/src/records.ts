import {
  type CertifySettings,
  DEFAULT_CERTIFY_SETTINGS,
  DEFAULT_SIGNATORIES,
  MAX_SIGNATORIES,
  type SignatoryPreset,
  isCustomSignatoryKey,
} from '@apg/shared';
import { type Db, all, nowIso, run } from './db/index.ts';

export function safeJson(text: string): Record<string, string> {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function safeJsonArray(text: string): unknown[] {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function getSettings(db: Db): CertifySettings {
  const settings: CertifySettings = { ...DEFAULT_CERTIFY_SETTINGS, signatories: DEFAULT_SIGNATORIES.map((item) => ({ ...item })) };
  for (const row of all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings')) {
    if (row.key === 'signatories') {
      // The four standard signatories stay in their fixed set; saved names and roles are taken where present. An
      // empty name falls back to the pre-filled one (to leave someone off a certificate, untick them in the editor).
      const saved = safeJsonArray(row.value) as Partial<SignatoryPreset>[];
      const standard = DEFAULT_SIGNATORIES.map((preset) => {
        const found = saved.find((item) => item?.key === preset.key);
        return {
          key: preset.key,
          name: typeof found?.name === 'string' && found.name.trim() ? found.name : preset.name,
          role: typeof found?.role === 'string' && found.role ? found.role : preset.role,
          signatureId: typeof found?.signatureId === 'number' ? found.signatureId : null,
        };
      });
      // People added in Settings come after the four standard roles, in the order they were added.
      const added = saved
        .filter((item) => typeof item?.key === 'string' && isCustomSignatoryKey(item.key) && typeof item.name === 'string' && item.name.trim())
        .map((item) => ({
          key: item.key as string,
          name: item.name as string,
          role: typeof item.role === 'string' ? item.role : '',
          signatureId: typeof item.signatureId === 'number' ? item.signatureId : null,
        }));
      settings.signatories = [...standard, ...added].slice(0, MAX_SIGNATORIES);
    } else if (row.key === 'companyName' || row.key === 'companyAddress') {
      settings[row.key] = row.value;
    }
  }
  return settings;
}

export function saveSettings(db: Db, changes: Partial<CertifySettings>): void {
  for (const [key, value] of Object.entries(changes)) {
    run(
      db,
      'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      { key, value: typeof value === 'object' ? JSON.stringify(value) : String(value ?? '') },
    );
  }
}

export function logActivity(db: Db, internId: number | null, actor: string, action: string): void {
  run(db, 'INSERT INTO activity (intern_id, actor, action, created_at) VALUES (:intern, :actor, :action, :now)', {
    intern: internId,
    actor,
    action,
    now: nowIso(),
  });
}
