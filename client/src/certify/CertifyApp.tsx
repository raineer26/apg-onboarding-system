import { Award, FilePen, LayoutTemplate, Settings, UserRound, Users } from 'lucide-react';
import { type CertificateSummary, type CertifyIntern, certificateTitle } from '@apg/shared';
import { api } from '../api.ts';
import { appUrl } from '../apps.ts';
import { HelpButton } from '../components/Guide.tsx';
import { SearchPalette, type SearchSource } from '../components/SearchPalette.tsx';
import { NotFound, type Routed, SignedInApp } from '../components/SignedInApp.tsx';
import type { AppInfo } from '../components/ui.tsx';
import { matchPath } from '../router.tsx';
import { certifyTour } from '../tours.ts';
import { CertificateEditor, CompletionRedirect } from './CertificateEditor.tsx';
import { CertificatesPage } from './Certificates.tsx';
import { CertifySettingsPage } from './CertifySettings.tsx';

/** Certify's search: certificates (by person, title or member), interns, and pages. */
const CERTIFY_SEARCH: SearchSource = {
  placeholder: 'Search a certificate, a name or a page…',
  buttonTitle: 'Search certificates, interns and pages (Ctrl+K)',
  pages: [
    { key: 'p-certs', group: 'Pages', icon: <Award aria-hidden />, title: 'Certificates', sub: 'Make one, or open one made', to: '/', haystack: 'certificates home make designs' },
    { key: 'p-settings', group: 'Pages', icon: <Settings aria-hidden />, title: 'Settings', sub: 'Signatories, signature pictures, backups', to: '/settings', haystack: 'settings signatories signature backups company address' },
    { key: 'p-onboard', group: 'Pages', icon: <Users aria-hidden />, title: 'Interns', sub: 'Opens APG Onboard', to: appUrl('onboard', '/'), haystack: 'interns onboard records' },
  ],
  load: async (signal) => {
    const [certificates, interns] = await Promise.all([api<CertificateSummary[]>('/certificates', { signal }), api<CertifyIntern[]>('/interns', { signal })]);
    return [
      {
        group: 'Certificates',
        limit: 6,
        preview: { count: 4, label: 'Latest certificates' },
        items: certificates.map((item) => ({
          key: `c-${item.id}`,
          group: 'Certificates',
          icon: <FilePen aria-hidden />,
          title: item.internName || 'No name yet',
          sub: `${certificateTitle(item)} · ${item.status === 'draft' ? 'Draft' : 'Issued'}`,
          to: `/certificates/${item.id}`,
          haystack: `${item.internName} ${certificateTitle(item)} ${item.members.join(' ')} certificate`.toLowerCase(),
        })),
      },
      {
        group: 'Interns',
        limit: 4,
        items: interns
          .filter((intern) => !intern.archived)
          .map((intern) => ({
            key: `i-${intern.id}`,
            group: 'Interns',
            icon: <UserRound aria-hidden />,
            title: intern.fullName,
            sub: `${intern.employeeId ? `${intern.employeeId} · ` : ''}Show their certificates`,
            to: `/?q=${encodeURIComponent(intern.fullName)}`,
            haystack: `${intern.fullName} ${intern.sortName} ${intern.employeeId}`.toLowerCase(),
          })),
      },
    ];
  },
};

/** Making a certificate, in four steps. */
const CERTIFY_STEPS = [
  { icon: LayoutTemplate, title: 'Pick a design', text: 'On Certificates, press one of the designs under "Make a certificate", or one of your saved templates.' },
  { icon: UserRound, title: 'Choose who receives it', text: 'Pick the intern from the list (their details fill in by themselves), type a name, or name a group and add its members.' },
  { icon: FilePen, title: 'Check the wording', text: 'Click any words on the certificate to change them. Tick who signs. It saves by itself as you go.' },
  { icon: Award, title: 'Issue it', text: 'Press "Issue certificate". A Certificate of Completion also lands on the intern\'s Documents tab in Onboard.' },
];

/** APG Certify: certificates of completion, awards and custom certificates. Interns come from APG Onboard. */
const CERTIFY: AppInfo = {
  tools: (
    <>
      <SearchPalette source={CERTIFY_SEARCH} />
      <HelpButton
        steps={CERTIFY_STEPS}
        description="Four steps from a design to an issued certificate."
        tourFor={certifyTour}
        storageKey="apg:certify-guide-dismissed"
        appName="APG Certify"
      />
    </>
  ),
  key: 'certify',
  title: 'APG Certify',
  sections: [
    {
      to: '/',
      label: 'Certificates',
      icon: Award,
      match: (path) => path === '/' || path.startsWith('/certificates') || path.startsWith('/interns'),
      count: (overview) => overview.certificateDrafts,
      countLabel: 'draft',
    },
  ],
  settings: { to: '/settings', match: (path) => path.startsWith('/settings') },
};

function certifyPage(path: string): Routed {
  let params: Record<string, string> | null;
  if (path === '/' || path === '/certificates') return { page: <CertificatesPage /> };
  if (path === '/settings') return { page: <CertifySettingsPage /> };
  if ((params = matchPath('/certificates/:id', path))) return { page: <CertificateEditor certificateId={Number(params.id)} /> };
  // From an intern's Documents tab in Onboard: open (or start) their Certificate of Completion.
  if ((params = matchPath('/interns/:id/completion', path))) return { page: <CompletionRedirect internId={Number(params.id)} /> };
  return { page: <NotFound home="Go to certificates" />, frameless: true };
}

export function CertifyApp() {
  return <SignedInApp app={CERTIFY} route={certifyPage} />;
}
