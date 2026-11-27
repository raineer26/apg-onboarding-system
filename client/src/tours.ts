import { matchPath } from './router.tsx';
import type { TourDef } from './components/Tour.tsx';

/** APG Onboard's tours: the Interns page (the first one a newcomer is offered) and an intern's record. */
export function onboardTour(path: string): TourDef | null {
  if (path === '/' || path === '/interns') {
    return {
      id: 'interns',
      steps: [
        {
          title: 'Welcome to APG Onboard',
          body: 'This short tour shows where things are and what they are for. Press Next to go on, or Skip tour to leave at any time.',
        },
        {
          target: '.attention, .attention-clear',
          title: 'Needs attention',
          body: 'Interns who need something from HR, most urgent first. Hover a count to see who and why; press it to list them.',
        },
        {
          target: '.filter-bar .search',
          title: 'Find an intern',
          body: 'Type a name, employee ID, school or course. Press / on the keyboard to jump here from anywhere on the page.',
        },
        {
          target: '.filter-bar .filter-select.is-inline',
          title: 'Filters, always here',
          body: 'Current, past or all interns, or one batch (everyone in it); then the internship status and the requirements. More has school, role and grouping.',
        },
        {
          target: '.view-switch',
          title: 'List or Checklist',
          body: "Checklist shows every intern's five requirements side by side: a check when both copies are in.",
        },
        {
          target: '.data-table tbody tr',
          title: 'Open an intern',
          body: 'Click a name to open their record: requirements, OJT hours, documents and their private intern link.',
        },
        {
          target: '.toolbar-actions .btn-primary',
          title: 'Add an intern',
          body: 'Only the name is needed to start. Then send them their link to fill in the rest from their phone.',
        },
        {
          target: '.header-links',
          title: 'Top right',
          body: '? opens this tour and How it works. The gear is Settings, the grid switches to APG Certify, and your name has Sign out.',
        },
        {
          title: "You're all set",
          body: "Open an intern to see their record. Pages with their own tour have it under the ? button.",
        },
      ],
    };
  }
  if (matchPath('/interns/:id', path)) {
    return {
      id: 'record',
      steps: [
        {
          target: '.id-flip',
          title: 'Their APG ID',
          body: 'The printed ID from the attendance system. Click it to turn it over for their contact details and school coordinator.',
        },
        {
          target: '.title-hours',
          title: 'Hours at a glance',
          body: 'The OJT hours rendered of those required (their school and course are under the name). Click it for OJT details.',
        },
        {
          target: '.record-tabs',
          title: 'Three tabs',
          body: 'Requirements; OJT details (the internship dates, batch, work days, hours and pace); and Documents such as the Certificate of Completion.',
        },
        {
          target: '.req-card',
          title: 'One card per requirement',
          body: 'Tick "Scanned copy" when the file is in (drop it on the card to upload it) and "Physical copy" when the signed original is in the cabinet. Both in, it turns green.',
        },
        {
          target: '.req-drop',
          title: 'Upload several',
          body: 'Drop several files at once. Each is matched to a requirement by its name, for you to check before uploading.',
        },
        {
          target: '.toolbar-actions button',
          text: 'Intern link',
          title: 'Intern link',
          body: 'A private page where the intern fills in their details and uploads scanned copies from their phone. It comes with a ready-to-send message and a QR code.',
        },
        {
          target: '.toolbar-actions .more-menu',
          title: 'More',
          body: 'History of changes, the one-page print sheet, the ID picture, and archiving.',
        },
        {
          target: '.toolbar-actions .btn-primary',
          title: 'Edit profile',
          body: 'Change their details, required hours and internship dates.',
        },
      ],
    };
  }
  return null;
}

/** APG Certify's tours: the Certificates page and the editor. */
export function certifyTour(path: string): TourDef | null {
  if (path === '/') {
    return {
      id: 'certificates',
      steps: [
        {
          title: 'Welcome to APG Certify',
          body: "Certificates from APG's own designs. Press Next to go on, or Skip tour to leave at any time.",
        },
        {
          target: '.design-gallery',
          title: 'Make a certificate',
          body: 'Pick a design. For a Certificate of Completion or an award, tick one intern, or several to make one certificate each.',
        },
        {
          target: '.list-head',
          title: 'Certificates made',
          body: 'Every certificate, with a search, a type filter, and Drafts or Issued.',
        },
        {
          target: '.table-wrap tbody tr',
          title: 'Open one',
          body: 'Open goes to the editor. The eye shows the issued PDF, and the copy icon starts a new one with the same text.',
        },
        {
          target: '.table-wrap thead input[type="checkbox"]',
          title: 'Several at once',
          body: 'Tick rows to go through them one after another, set the date given, issue them, download them as a ZIP, or delete them.',
        },
        {
          target: '.header-links',
          title: 'Top right',
          body: '? opens this tour and How it works. The gear is Settings (signatories and signature pictures), the grid switches to APG Onboard, and your name has Sign out.',
        },
        {
          title: "You're all set",
          body: 'Open a certificate to see the editor. It has its own tour under the ? button.',
        },
      ],
    };
  }
  if (matchPath('/certificates/:id', path)) {
    return {
      id: 'editor',
      steps: [
        {
          target: '.cert-stage',
          title: 'The certificate',
          body: 'Click any words on it to change them on the right. Undo, redo and zoom are on the bar above it.',
        },
        {
          target: '.cert-pages',
          title: 'Opened together',
          body: 'Certificates opened together are a set: Previous and Next go through them, saving as you go.',
        },
        {
          target: '.cert-panel-status',
          title: 'Draft or issued',
          body: 'A certificate stays a draft until it is issued. An issued one shows when, and its PDF.',
        },
        {
          target: '.cert-panel',
          title: 'Details and words',
          body: "The date given, the intern's details and every line of text. Changes save by themselves.",
        },
        {
          target: '.signatory-row',
          title: 'Who signs',
          body: 'Tick up to four signatories, and change their order with the arrows.',
        },
        {
          target: '.page-head-actions, .editor-actions',
          title: 'Download or issue',
          body: "Download PDF to check it. Issue certificate saves the final PDF; a Certificate of Completion also goes onto the intern's record in Onboard.",
        },
      ],
    };
  }
  return null;
}
