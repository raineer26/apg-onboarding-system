# APG Internship Onboarding and Records System

One place for APG HR to keep each intern's onboarding records, instead of Drive folders and Sheets:

- **Intern profile**: name, school, course, contact details, emergency contact, role (e.g. IT / Marketing Associate, as
  in the attendance system), supervisor, required and completed OJT hours, and start and end dates. The profile also
  supplies the details printed on the Certificate of Completion.
- **Requirements checklist**: Medical Certificate, NBI or Police Clearance, MOU, Recommendation or Endorsement Letter, and
  CV or Résumé, each a card with a **Scan** and a **Paper** box:
  - **Scan**: ticked when the scanned copy is in. The stored file is an eye icon: hover for its name, size and date,
    press to preview it; replace and remove appear when the card is hovered. Drop a file on a card to upload it.
  - **Paper**: ticked when the paper copy is in the intern's file in the HR cabinet (the CV too).

  Each card's icon, top edge and status line are green when complete, amber when one copy is missing, and coral when
  nothing has come in; a line of five segments above the cards shows the whole checklist at a glance.
  There are no "date received" fields. Upload times are recorded automatically. **Upload several** (or dropping several
  files on the checklist) matches each file to a requirement by its name, e.g. "NBI Clearance - Ana.pdf", for HR to
  check before uploading.
- **Intern list**:
  - A one-line **Needs attention** strip, most urgent first: finished interns without a certificate, paper copies to
    collect, missing scans, intern links about to stop, interns behind on hours, and internships ending within 30
    days. Each count filters the list (press it again to show everyone); **Show names** opens the full lines with the
    interns' names and stays open or closed as left.
  - Search (press `/`), plus filters for internship status, requirements (including "missing a specific item"),
    school, role and archived.
  - Each row shows the intern's name with their employee ID, role and school underneath.
  - Grouping, sortable columns, and a **Checklist** view showing every intern's scan and paper status at a glance.
  - Export of what's on screen to a spreadsheet (CSV).
  - Filters are kept in the address bar, so a filtered list can be bookmarked.
- **Intern record**: the intern's **APG ID**. The front is the picture of their printed ID from the attendance system
  (or, until there is one, a drawn card in the same design). Click it to turn it over: the back, styled like the
  printed card's back, holds the contact details (mobile, email, address, emergency contact, supervisor, school OJT
  coordinator, He/She on certificates). Beside it, a strip with the school and course, OJT hours (completed of required) and the internship dates and
  status, then three tabs: **Requirements** (a progress line and one card per requirement, plus a drop tile for
  several files), **OJT hours** and **Documents & certificates**. The OJT hours tab shows hours rendered, required and remaining, progress, whether the
  intern is on track for the end date, and the hours a weekday needed to finish. HR updates hours there in hours and
  minutes. A **Print sheet** button gives a one-page summary for the intern's paper folder.
- **End dates are estimates until fixed:** an intern's end date depends on how they report, so when HR has not set one,
  Onboard estimates it from the intern's own pace (hours so far over the weekdays since they started) and shows it as
  "Dec 3, 2026 (est.)" on the list, the intern page, Certificates and the print sheet. The estimate moves as their hours
  come in, and "ending soon" uses it too. A finished intern's end date is the day they reached their required hours.
- **ID picture by hand:** an intern page's More menu can change or remove the picture of the printed ID (JPG, PNG or
  WebP), for interns the attendance system has no picture of.
- **Import from the attendance system** (Settings → Backups and data, admins): choose an attendance backup
  (`.apbackup`), check what will change, then import. Interns are matched by APG employee ID: new ones are added with
  their name, role, He/She, hours rendered, first day and ID picture; ones already here get their role, He/She, first
  day and ID picture updated (names and hours are never changed: the INTERN DTR sheet is the record of hours, as it also
  has the days before the kiosk started). An ID that already belongs to a differently named record here is listed and
  left alone.
  Hours count 8:00–17:00 less the 12:00–13:00 lunch, at most 8 a day. Payroll and bank details in the backup are
  never read or kept.
- **School directory** (the **Schools** tab): each school's OJT coordinator, email, phone, office address and notes, with
  the school's interns. Interns are linked by the school name on their profile (capital letters and extra spaces don't
  matter), and the coordinator shows on the intern's record and print sheet. Schools that interns list but that have no
  details yet are flagged. Renaming a school updates its interns' profiles.
- **Search everything**: press Ctrl+K (or Search at the top) to jump to an intern (by name, employee ID, school or
  course), a school or coordinator, a certificate, or a page.
- **Reminders**: the submission-link dialog writes a ready-to-send message listing exactly what the intern still owes,
  with the link, and shows a QR code the intern can scan (also saved as an image for printing).
- **Easy to use**: a "New here?" tip under Help on first visit, which opens the five "How it works" steps (Help shows
  them any time), "?" tips that explain statuses, a Larger
  text switch, a Back link on inner pages, counts on the menu (e.g. certificate drafts), Undo after removing a file or
  deleting a certificate, and a warning with "Stay signed in" before the 12-hour sign-in ends.
- **Admin and staff accounts**: staff do the daily work. Only admins can delete intern records, change Settings, manage
  accounts and make backups. The system always keeps at least one admin.
- **Activity log**: every change across the system, with search and a filter by person (Settings → Activity log).
- **Company-issued documents**: the Internship Work Plan, the Certificate of Completion and the intern's awards live in
  the same record.
- **Certificates**: four kinds, using APG's own Canva designs (same artwork, fonts and layout).
  - **Certificate of Completion**: one per intern.
  - **Best in Listing** and **Best in Inquiries**: awards, given per period (e.g. "October 2026").
  - **Custom certificate**: free-hand, for events such as "Mr. and Ms. APG" or "Mr. Valentine". Pick the individual
    layout (award title, one name, citation) or the group layout (group name and its members). It can go to an intern
    or to anyone typed in, and every line starts as lorem ipsum to replace.

  They are made from the intern's record or from the **Certificates** page, which lists every certificate with filters
  (for example "finished, not issued yet"). In the editor the text fills itself in from the profile and Settings,
  including he/she wording from the intern's pronouns. HR can click any text to change it, make words bold, see the
  result live on the template, download the PDF, and issue it (save it to the record). For the Certificate of Completion, a signed
  scan can be uploaded instead. The editor also has Undo/Redo (Ctrl+Z / Ctrl+Y) and zoom.

  Working with several at once:
  - **Make a copy** starts a new certificate with the same text changes and signatories, for another intern or the next
    event (e.g. next year's "Mr. Valentine").
  - **New certificate → Several interns** starts the same certificate for many interns in one go ("Tick finished
    interns" for Certificates of Completion).
  - On the Certificates page, tick rows to **Prepare** them, **Issue** them (any that still need a detail
    are listed), or **Download** them as one ZIP.
- **Signature pictures**: admins can upload each signatory's signature in Settings (a PNG with a clear background is
  best). A certificate prints them above the names only when "Print signature pictures" is ticked; otherwise it is signed
  by hand.
- **Signatories**: HR-Marketing Officer, PRESIDENT/CEO, HR-Marketing Associate and IT Administrator, with their names
  pre-filled. Names and roles can be changed in Settings. Each certificate has a tick box per signatory, and the
  signature row spreads itself out for one to four of them. Names, roles and order can also be changed for one certificate only.
- **Filled in from the profile**: the ID at the top left of a certificate is the intern's **Employee ID** (e.g.
  `APG-2026-108`, the same ID as in the attendance system), and the He/She wording follows the intern's pronouns. Both
  are kept on the profile; each intern's Employee ID is unique and is how the attendance connection will find them.
- **Fits the screen**: laid out for a 1920×1080 laptop at 150%, with larger text and more room on bigger or 100%-scaled
  screens. Columns stack on tablets, and tables turn into cards on phones.
- **Intern links**: HR can send an intern a private link (the **Intern link** button on their record). The intern opens a phone-friendly page to fill in
  their own details and upload their requirement scans. On a phone, **Take photos** snaps each page of a paper document
  and sends them as one PDF (up to 10 pages). A link reaches only that intern's record, never shows any stored
  file, expires on a set date, and HR can turn it off at any time.
- **History**: every record keeps a log of who uploaded, ticked or changed what, and when.

Only HR accounts can sign in. The look follows [DESIGN.md](DESIGN.md), the Alpha Premier gold-and-black design used
by the attendance system.

## Stack

This uses the same tools as the Alpha Premier attendance system, minus the desktop shell:

| Layer | Technology |
| --- | --- |
| Screens | React 18, TypeScript, Vite, lucide-react (`client/`) |
| Server | Node.js, Express, helmet, express-rate-limit, multer (`server/`) |
| Database | SQLite built into Node (`node:sqlite`), WAL mode, numbered migrations (`server/src/db/migrations`) |
| PDFs | pdf-lib with @pdf-lib/fontkit, using the same font files as the on-screen preview |
| Shared rules | Requirement list, status rules, certificate text and layout (`shared/`), used by both the server and the screens |

The attendance system is a Tauri desktop app tied to one PC. This system runs as a small web server instead, for two
reasons:

- Intern links need an address that interns' phones can reach.
- More than one HR staff member can use it at the same time.

It could still be wrapped in Tauri later if that is ever needed.

## Run it

Needs **Node.js 22.13 or newer** (built and tested on Node 24).

```powershell
npm install
npm run seed      # optional: adds a demo HR account and six made-up interns
npm run dev       # opens the server on :4310 and the screens on http://localhost:5180
```

On a fresh install with no seed, the first visit asks you to create the first HR account. After `npm run seed`, the
sign-in page shows the demo account's email and password, with a button that fills them in (they are set in
[server/src/demo.ts](server/src/demo.ts)). That box disappears by itself once the demo account's password is changed or
the account is turned off in Settings. Do one of those before real use.

### On the office PC

```powershell
npm install
npm run build
npm start         # http://localhost:4310, and http://<this-PC's-IP>:4310 on the office network
```

1. In **Settings → IT setup → Intern link address**, set the link address to this PC's network address. The page lists the
   addresses it can see. Without it, links start with `localhost` and only open on that PC.
2. Allow port 4310 through Windows Firewall for the private network.
3. To keep it running after sign-out or a restart, start `npm start` from Task Scheduler at startup, or install it as a
   service with a tool such as NSSM.
4. If interns must reach the links from outside the office, the system needs to sit behind HTTPS on a public address
   (reverse proxy or hosting). In that case, set `APG_SECURE_COOKIES=1`.

| Setting | Default | What it does |
| --- | --- | --- |
| `APG_PORT` | `4310` | Port the server listens on |
| `APG_HOST` | `0.0.0.0` | Network interface (`127.0.0.1` keeps it to this PC) |
| `APG_DATA_DIR` | `./data` | Where the database and uploaded files are kept |
| `APG_SECURE_COOKIES` | off | Set to `1` when the system is served over HTTPS |

## Data, backups and privacy

Everything lives in the **`data/` folder**: `app.db` (the database) and `uploads/` (every scan and issued document).
The folder is in `.gitignore` and must never be committed.

Back it up from **Settings → Backups** (admins only):

- **Download a backup** gives one ZIP with a safe copy of the database and every stored file, taken while the system
  keeps running.
- **Save a copy every day to this folder** keeps daily ZIPs in a folder on the server PC (a synced company drive or a
  network drive is best) and deletes the oldest beyond the number to keep.
- To restore, follow the `READ ME.txt` inside the ZIP: stop the system, set the old `data` folder aside, put `app.db`
  and `uploads/` from the ZIP into a new `data` folder, and start again.

Removed files and deleted certificates stay restorable with Undo for 30 minutes, then are deleted for good.

Medical certificates and clearances count as sensitive personal information under the Data Privacy Act (RA 10173).
The system is built around that:

- Only signed-in HR accounts can open records and files. Passwords are stored as salted scrypt hashes, and sessions end
  after 12 hours.
- Files are never served as public links. Each one is checked by its real content (PDF, JPG, PNG, Word) before it is
  stored under a random name.
- Intern links can only add information and upload scans. They never send files back.
- Sign-in attempts and intern-link requests are rate-limited, and writes from other websites are blocked.
- Deleting an intern record deletes all of its files. Archiving hides the record but keeps it.

## Certificate templates

A template is a folder in [server/certificate-templates/](server/certificate-templates). The five templates there are
rebuilt from APG's Canva certificate design:

| Folder | Kind | Canva page |
| --- | --- | --- |
| `apg-completion` | `completion` | Certificate of Completion |
| `apg-best-listing` | `best_listing` | Best in Listing |
| `apg-best-inquiries` | `best_inquiries` | Best in Inquiries |
| `apg-custom-individual` | `custom` | Same layout as the award pages, with lorem ipsum text |
| `apg-custom-group` | `custom` | Group recognition |

The Canva pages are A4 landscape, so the templates are too (842 × 595 PDF points). The artwork in `apg-artwork/` is
each Canva page with its text and signature lines taken out; the system draws those on top.

Each `template.json` names the certificate it is for in `"kind"`. `"default": true` marks the template used for new
certificates of that kind. It holds:

- `background`: the artwork file. Use A4 landscape, at least 2526 × 1785 px.
- `fields`: the text drawn on top. Each field sets its position (in points from the top left; `y` is the baseline of
  the first line), width, alignment, font, size, colour, letter spacing, and how many lines it may wrap to. Long text
  shrinks down to `minSize` before it is flagged as too long. `**double asterisks**` in the text make words bold, and
  `"group": "more"` tucks a field under "More text" in the editor.
- `signatures`: where the signature row sits and how it spreads out for one to four signatories.
- `defaultSignatories`: which signatories are ticked on a new certificate, optionally with a different role (the
  award pages print "HR Officer").

A field's `source` text can use these tokens, which fill in from the profile, the issue date and Settings:

`{fullName}`, `{firstName}`, `{lastName}`, `{school}`, `{course}`, `{department}`, `{supervisor}`, `{requiredHours}`,
`{completedHours}`, `{hours}` (completed hours, or the required hours if no completed hours are entered yet),
`{startDate}`, `{endDate}`, `{He}`, `{he}`, `{His}`, `{his}`, `{him}` (from the intern's pronouns), `{issueDate}`,
`{issueDay}` (e.g. 22nd), `{issueMonth}`, `{issueYear}`, `{awardPeriod}`, `{awardTitle}`, `{employeeId}` (blank for someone outside the intern list),
`{companyName}`, `{companyAddress}`.

The fonts in `certificate-templates/fonts/` are the ones the Canva design uses (Radley, Alice, Italianno and Arimo),
all under the SIL Open Font License.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Server and screens with live reload |
| `npm run build` | Builds the screens into `client/dist` |
| `npm start` | Runs the server, which also serves the built screens |
| `npm run seed` | Adds demo data to an empty database |
| `npm test` | Shared-rule tests and API tests (sign-in, checklist, uploads, links, certificates) |
| `npm run typecheck` | TypeScript checks for all three packages |

## Layout

```text
client/    React screens: sign-in, intern list, intern record, certificate editor, settings, intern submission page
server/    Express API, SQLite, file storage, PDF generation, certificate templates
shared/    Requirement list, statuses, certificate tokens and text layout used by both sides
scripts/   Dev launcher
data/      Database and uploaded files (created at runtime, not committed)
```
