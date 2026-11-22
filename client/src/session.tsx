import { type AppSettings, type HrUser } from '@apg/shared';
import { createContext, useContext } from 'react';

export interface SessionValue {
  user: HrUser;
  signOut: () => Promise<void>;
  settings: AppSettings | null;
  setSettings: (settings: AppSettings) => void;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside a signed-in page');
  return value;
}
