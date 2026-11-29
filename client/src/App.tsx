import { Users } from 'lucide-react';
import { useEffect } from 'react';
import { appUrl } from './apps.ts';
import { HelpButton } from './components/Guide.tsx';
import { NotificationBell } from './components/Notifications.tsx';
import { SearchPalette } from './components/SearchPalette.tsx';
import { NotFound, type Routed, SignedInApp } from './components/SignedInApp.tsx';
import type { AppInfo } from './components/ui.tsx';
import { ActivityPage } from './pages/Activity.tsx';
import { InternList } from './pages/InternList.tsx';
import { InternRecordPage } from './pages/InternRecord.tsx';
import { PrintSheet } from './pages/PrintSheet.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { SubmitPage } from './pages/Submit.tsx';
import { matchPath, useRouter } from './router.tsx';
import { onboardTour } from './tours.ts';

/** APG Onboard: interns, their requirements, hours and IDs, and intern links. */
const ONBOARD: AppInfo = {
  key: 'onboard',
  title: 'APG Onboard',
  sections: [
    { to: '/', label: 'Interns', icon: Users, match: (path) => path === '/' || path.startsWith('/interns') },
  ],
  settings: { to: '/settings', match: (path) => path.startsWith('/settings') || path.startsWith('/activity') },
  tools: (
    <>
      <SearchPalette />
      <NotificationBell />
      <HelpButton tourFor={onboardTour} />
    </>
  ),
};

export function App() {
  const { path } = useRouter();
  const submit = matchPath('/submit/:token', path);
  if (submit) return <SubmitPage token={submit.token} />;
  return <SignedInApp app={ONBOARD} route={onboardPage} loadSettings />;
}

function onboardPage(path: string): Routed {
  let params: Record<string, string> | null;
  // The list lives at the start; /interns is what people type or guess, so it opens the same list.
  if (path === '/' || path === '/interns') return { page: <InternList /> };
  // The Schedule page was removed (2026-11-27); each intern's days are on the Interns list and their record.
  if (path === '/schedule') return { page: <InternList /> };
  if (path === '/settings') return { page: <SettingsPage /> };
  if (path === '/activity') return { page: <ActivityPage /> };
  // The Schools page was removed (2026-11-26); its old address opens the Interns list.
  if (path === '/schools') return { page: <InternList /> };
  // Certificates moved to APG Certify; old bookmarks open the same place there.
  if (path === '/certificates') return { page: <MovedToCertify to={`/${window.location.search}`} />, frameless: true };
  if ((params = matchPath('/certificates/:id', path))) return { page: <MovedToCertify to={`/certificates/${params.id}`} />, frameless: true };
  if ((params = matchPath('/interns/:id/certificate', path))) return { page: <MovedToCertify to={`/interns/${params.id}/completion`} />, frameless: true };
  if ((params = matchPath('/interns/:id/print', path))) return { page: <PrintSheet internId={Number(params.id)} />, frameless: true };
  if ((params = matchPath('/interns/:id', path))) return { page: <InternRecordPage key={params.id} internId={Number(params.id)} /> };
  return { page: <NotFound home="Go to interns" />, frameless: true };
}

function MovedToCertify({ to }: { to: string }) {
  useEffect(() => window.location.replace(appUrl('certify', to)), [to]);
  return null;
}
