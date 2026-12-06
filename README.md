<p align="center">
  <img src="client/src/assets/onboard-icon.png" width="96" alt="APG Onboard icon" />
  &nbsp;&nbsp;&nbsp;
  <img src="client/src/assets/certify-icon.png" width="96" alt="APG Certify icon" />
</p>

<h1 align="center">APG Onboard and APG Certify</h1>

<p align="center">
  <strong>Intern onboarding records and certificates for Alpha Premier Group HR.</strong><br />
  Two web apps, one HR sign-in, connected by a private bridge.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/node-%E2%89%A522.13-339933?style=flat-square" alt="Node.js 22.13 or newer" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square" alt="React 18" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/server-Express-404040?style=flat-square" alt="Express" />
  <img src="https://img.shields.io/badge/store-SQLite-003B57?style=flat-square" alt="SQLite" />
</p>

<p align="center">
  <a href="#apg-onboard">Onboard</a> ·
  <a href="#apg-certify">Certify</a> ·
  <a href="#how-the-two-apps-work-together">The bridge</a> ·
  <a href="#install-and-run">Run it</a> ·
  <a href="#data-backups-and-privacy">Data and privacy</a> ·
  <a href="#tech-stack">Stack</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <img src="docs/screenshots/systems.png" width="800" alt="Choose a system: APG Onboard and APG Certify after one HR sign-in" />
</p>

<p align="center">
  <em>One HR sign-in opens both apps. Every screenshot in this README uses the made-up demo data from <code>npm run seed</code>.</em>
</p>

---

## What is it?

APG HR used to keep intern records in a Google Sheet (one tab per batch) with the scanned papers in Drive folders.
This repository replaces that with two small web apps that run side by side on an office PC:

| | APG Onboard | APG Certify |
| --- | --- | --- |
| **Job** | Each intern's onboarding record | Certificates for interns and anyone else |
| **Holds** | Profile, five requirements, OJT hours, APG ID card, intern links, history | Certificates, templates, signatories, signature pictures |
| **Home page** | The Interns list | The certificate maker |
| **Port** | `4310` (`5180` while developing) | `4320` (`5181` while developing) |
| **Database** | `data/app.db` | `data/certify/certify.db` |

- **One record per intern** — profile, requirements, hours, documents and a full history, grouped by batch.
- **Scanned and physical copies** — each of the five requirements tracks the scan and the signed paper separately.
- **Private intern links** — each intern gets their own phone-friendly link (and QR code) to send their details and scans.
- **OJT hours with pace** — hours rendered against required, on-track or behind, and an estimated end date.
- **Needs attention** — one strip lists who owes papers, who is behind, whose link is about to stop and who needs a certificate.
- **Certificates from APG's own designs** — five designs rebuilt from the company's Canva artwork, filled in from the record, issued one at a time or in batches.
- **Admin tools** — admin and staff roles, an activity log, Undo, daily backups and a printable record sheet.
- **Imports** — the HR intern sheet (`.xlsx`) and the attendance system's backup (`.apbackup`), matched by APG employee ID; payroll and bank details are never read.

It uses the same tools as the Alpha Premier Attendance system (React, TypeScript, Vite, Node.js, SQLite), minus the
desktop shell. The attendance system is a Tauri app tied to one front-desk PC; this one runs as a small web server
because intern links need an address interns' phones can reach, and more than one HR staff member uses it at once.

## APG Onboard

<p align="center">
  <img src="docs/screenshots/onboard-interns.png" width="800" alt="APG Onboard Interns list with the Needs attention strip" />
</p>

### Interns list

The home page. Interns are recorded by **batch** (HR's intake groups), and archived interns stay reachable.

| Part | What it does |
| --- | --- |
| **Needs attention** | Counts, most urgent first: finished interns without a certificate, physical copies to collect, missing scanned copies, intern links about to stop, interns behind on hours, internships ending within 30 days. Each count filters the list; hovering shows up to five names and why. |
| **Search and filters** | Search (`/`), then *which interns* (current, past, all, or one batch), *internship status* and *requirements*. **More** adds school, role and Group by. Filters live in the address bar, so a filtered list can be bookmarked. |
| **List / Checklist** | The list shows status, hours and requirement progress; the Checklist view shows one mark per requirement and folds interns with everything in into one line. |
| **Export** | An Excel file (`.xlsx`): chosen batches with one tab each, like HR's sheet, or only the interns shown. |
| **Intern links** | Makes private links for a whole batch at once (see [Intern links](#intern-links)). |

Statuses come from the dates and hours (**Upcoming**, **Ongoing**, **Hours done**, **No dates yet**) or from how HR
marked the internship's end (**Completed**, **Incomplete**, **Terminated**). Long lists come in pages of 10, 25 or 50.

### Intern record

<p align="center">
  <img src="docs/screenshots/onboard-record.png" width="800" alt="Intern record with the APG ID card and the requirement cards" />
</p>

On the left is the intern's **APG ID**: the picture of their printed ID from the attendance system, or a drawn card in
the same design until there is one. Click it to flip it over; the back holds the contact details. The record has three
tabs.

**Requirements** — one card per requirement, each with a **Scanned copy** and a **Physical copy** box:

| Requirement | Notes |
| --- | --- |
| Medical Certificate | |
| NBI or Police Clearance | The card records which one |
| Memorandum of Understanding (MOU) | |
| Recommendation or Endorsement Letter | |
| CV or Résumé | |

- Cards turn green when complete, amber when one copy is missing and coral when nothing has come in.
- Drop a file on a card to upload it, or use **Upload several**, which matches each file to a requirement by its name.
- A requirement can be marked **Not needed** for one intern, and the day a physical copy came in is kept.
- Earlier batches handed in paper only, so a setting (*Scanned copies start with Batch*) asks them for the physical copy alone.
- Files are previewed in the app; removing or replacing one can be undone for 30 minutes.

<p align="center">
  <img src="docs/screenshots/onboard-ojt.png" width="800" alt="OJT details tab with the hours ring and the Pace card" />
</p>

**OJT details** — the internship dates, status, batch and work days; a ring with the percentage done and the hours
remaining; and a **Pace** card (On track or Behind schedule, and the hours a work day needed to finish by the end date).

- **Update hours** takes hours and minutes and the day they were counted *as of*, so hours typed in late do not make an intern look behind.
- When no end date is set, Onboard **estimates** one from the intern's own pace over their work days and shows it as "(est.)".
- Once the hours are done, the Pace card becomes **Next step**: first **Google reviews** while any are unchecked, then **Open in Certify**; after the certificate, **Mark Completed and archive**.
- A **Google reviews** card lists each place the intern is asked to review, with **Open review**, the **Screenshot**, and who checked it and when (see [Google reviews before the certificate](#google-reviews-before-the-certificate)).
- Answers an intern sent through their link that differ from the record wait here with **Use** and **Keep**.

**Documents** — the Internship Work Plan and the Certificate of Completion (issued from Certify, uploaded as a signed
scan, or recorded as given before Onboard existed), plus every award or group certificate the intern received in Certify.

Also on the record: **Suspensions** (certain weekdays for a while, with a red tag on the list), **Print sheet** (a
one-page summary for the paper folder), the hours chip, Remarks, and a **History** of who uploaded, ticked or changed
what, and when.

### Intern links

<p align="center">
  <img src="docs/screenshots/intern-link-phone.png" width="300" alt="The intern's private link page on a phone" />
</p>

There is no general sign-up link: each link opens **one intern's own record** only. HR makes one from the record, or for
a whole batch at once, and shares it as a ready-to-send message or a QR code (shown big on screen, or saved as one
picture for the batch).

| Step | What the intern does |
| --- | --- |
| **1. Your details** | Name, gender (for He/She on the certificate), mobile, email, address, emergency contact, school and course, plus required OJT hours, first day and work days. Every field is checked as they type and again on the server. |
| **2. Requirements** | Uploads each paper (sent the moment it finishes, with progress and **Try again**), or **Take photos** of a paper document, which become one PDF (up to 10 pages). A paper not ready yet can be marked **I'll send this later**. |
| **3. Review and submit** | Checks everything at a glance and submits to HR. |
| **4. Google reviews** | Shown from the start but locked until 90% of the required hours are done (HR can open it early). For each place: opens it in Google Maps, posts an honest review, then pastes the review's own link and adds a screenshot. |

- A link never shows any stored file, expires on a set date (14 days by default, at most 60) and can be turned off at any time.
- An intern's answer fills the record only where it is empty; where HR already set something else, it waits for HR.
- What interns do through their links rings the **bell** at the top right of Onboard, per HR account.

### Google reviews before the certificate

HR's rule: before the Certificate of Completion, an intern reviews two places on Google Maps (Alpha Premier Group of
Companies and Virtual Office Alpha Premier Group by default; the list is in **Settings → Before the Certificate of
Completion**, where an admin can also switch the rule off).

| Who | What happens |
| --- | --- |
| **Intern** | On step 4 of their link, sends each review's link (Google Maps links only) and a screenshot. A review HR could not find can be sent again; a verified one is locked. |
| **HR (staff or admin)** | On the intern's OJT details tab, opens the link and presses **Verified** or **Not found** (with a few words the intern will read). **Open it now** unlocks the step early for one intern. The same link sent by two interns is flagged. |
| **Admin** | Can **Waive** a review with a reason (e.g. no Google account). |

Until every place is verified or waived, Onboard and Certify refuse three things: issuing the Certificate of Completion,
uploading a signed copy of it, and marking the internship **Completed**. Drafts can still be prepared, awards are not
held, and marking an intern Incomplete or Terminated stays free. Interns who already have a certificate, and past
interns (archived before the rule began), are not asked; archiving an intern later does not lift the rule. Reviews waiting for HR show in **Needs attention**, on the bell, in the reminder
message and on the print sheet, and stay on the record after archiving.

### Imports

Both are in **Settings → Backups and data** (admins only) and show what will change before anything is saved.

| Import | From | What it does |
| --- | --- | --- |
| **HR intern sheet** | HR's Google Sheet, downloaded as `.xlsx` | Reads every batch tab and the row colours of the sheet's legend (Completed, Incomplete, Terminated). Makes a backup first, fills only what is empty, never duplicates, and keeps any value it cannot read word for word in the intern's remarks. |
| **Attendance system** | An attendance backup (`.apbackup`) | Matches interns by **APG employee ID**: adds new ones with name, role, He/She, hours and ID picture; updates role, He/She, first day and ID picture for ones already here. Hours count 8:00–17:00 less the 12:00–13:00 lunch, at most 8 a day. Payroll and bank details are never read or kept. |

### Everywhere in Onboard

- **Search everything** with `Ctrl+K`: an intern (by name, employee ID, school or course), a page, or a school.
- **Guided tours** of the main pages, "How it works" under **?**, and a **Larger text** switch in Settings.
- **Admin and staff accounts**: staff do the daily work; only admins delete records, change Settings, manage accounts and make backups.
- **Activity log** of every change across the system, with search and a filter by person.
- **Safe editing**: Edit profile saves only changed fields and refuses to overwrite someone else's change; closing a form with unsaved changes asks first.
- **Fits the screen**: laid out for a 1920×1080 laptop at 150% scaling; columns stack on tablets and tables turn into cards on phones.

## APG Certify

<p align="center">
  <img src="docs/screenshots/certify-home.png" width="800" alt="APG Certify certificate maker and the Certificates made list" />
</p>

Certify's home is a certificate maker. **Make a certificate** shows the designs; pick one, tick who receives it (or type
a name for anyone who is not an intern) and the editor opens. **Certificates made** lists every certificate with search,
a type filter and All / Drafts / Issued.

| Design | Kind | For |
| --- | --- | --- |
| Certificate of Completion | `completion` | One per intern |
| Best in Listing | `best_listing` | An award for an intern, per period (e.g. "November 2026") |
| Best in Inquiries | `best_inquiries` | An award for an intern, per period |
| Individual award | `custom` | Any title, for anyone (e.g. an event award) |
| Group recognition | `custom` | A group name and its members (interns ticked from the list, or names typed) |

<p align="center">
  <img src="docs/screenshots/certify-editor.png" width="800" alt="Certificate editor with a Certificate of Completion draft" />
</p>

<p align="center"><em>Signatory names are placeholders in these screenshots.</em></p>

### The editor

- Text **fills itself in** from the intern's profile in Onboard (name, school, course, dates, hours, employee ID, He/She wording) and Certify's Settings.
- **Click any words** on the certificate to change them, make words bold, and see the result live on the template; Undo/Redo and zoom.
- **Signatories**: tick up to four per certificate; names and roles come from Settings, and can be changed for one certificate only. Signature pictures print only when asked for.
- **Issue** saves the final PDF. An issued Certificate of Completion lands on the intern's record in Onboard by itself.
- A Certificate of Completion can be prepared at any time, but **Issue** waits until the intern's Google reviews are checked in Onboard; the editor and the intern picker say how many are done.
- **Save as template** keeps a certificate's design, wording and signatories (without the person) to start new ones from.

### Several at once

| Feature | What it does |
| --- | --- |
| **Tick several interns** | One ticked intern opens the editor; two or more make one certificate each in one go. |
| **Previous / Next** | Certificates opened together are a set ("2 of 6"), with Page Up / Page Down; changes save before moving. |
| **Bulk actions** | Tick rows in Certificates made to open, set the date given, issue, download or delete them (deleting can be undone for 30 minutes). |
| **Download** | One PDF for printing (one certificate per page), separate PDFs in a ZIP, or separate 300 dpi JPGs in a ZIP. Files are named after the certificate and the person. |
| **Make a copy** | A new certificate with the same text changes and signatories. |
| **Changed since issued** | Flags an issued certificate edited afterwards, until it is issued again. |

Certify shows no internship details, hours or checklists: those stay in Onboard. It also has its own Settings
(company details, signatories, signature pictures) and its own backups.

## How the two apps work together

```text
   Browser (HR)                         Browser (HR)
        │                                    │
        ▼                                    ▼
 ┌───────────────┐   private bridge   ┌───────────────┐
 │  APG Onboard  │◄──────────────────►│  APG Certify  │
 │  :4310        │   X-APG-Bridge-Key │  :4320        │
 │  data/app.db  │                    │  certify.db   │
 └───────────────┘                    └───────────────┘
   HR accounts,                         certificates,
   interns, files                       templates, signatories
```

- **Interns live in Onboard.** Certify keeps no copy: it asks Onboard for the list of names and employee IDs to pick from, and for one intern's details only when a certificate is drawn. Contact details, papers and links never leave Onboard.
- **The bridge** is a few addresses that only the other app's server can use. Each request carries an app key in the `X-APG-Bridge-Key` header, compared in constant time; browsers never see it. Onboard makes the key on first start (`data/bridge.key`) and Certify reads the same file; on separate computers, give both the same `APG_BRIDGE_KEY`.
- **One sign-in.** HR accounts are kept in Onboard. Certify passes sign-in, sign-out and "Stay signed in" through to Onboard and asks it who each request's sign-in cookie belongs to (cached for 15 seconds), so one sign-in opens both.
- **Links between them** use the same computer name with the other app's port. A build can point elsewhere with `VITE_ONBOARD_URL` / `VITE_CERTIFY_URL`.

| Route | On | Purpose |
| --- | --- | --- |
| `GET /api/bridge/interns` | Onboard | Names, employee IDs and roles to pick from, and whether Google reviews still hold the certificate |
| `GET /api/bridge/interns/:id` | Onboard | One intern's profile for a certificate, without contact details |
| `GET` / `PUT /api/bridge/interns/:id/coc` | Onboard | Read or file the Certificate of Completion PDF on the intern's record (`PUT` answers 409 while Google reviews are unchecked) |
| `GET /api/bridge/interns/:id/certificates` | Certify | The certificates an intern received, for their Documents tab |
| `GET /api/bridge/highest-intern-id` | Certify | Keeps Onboard from ever reusing an intern number Certify knows |
| `/api/auth/state` · `login` · `logout` · `extend` | Certify | Passed through to Onboard's HR sign-in |

The plan for moving both apps onto company-wide accounts and live attendance data is in
[docs/ONBOARD-CERTIFY-SPLIT.md](docs/ONBOARD-CERTIFY-SPLIT.md).

## Install and run

Needs **Node.js 22.13 or newer** (for the built-in `node:sqlite`).

```powershell
npm install
npm run seed      # optional: a demo HR account and six made-up interns
npm run dev       # Onboard on http://localhost:5180, Certify on http://localhost:5181 (APIs on :4310 and :4320)
```

On a fresh install with no seed, the first visit asks you to create the first HR account (in Onboard; Certify uses the
same accounts). After `npm run seed`, the sign-in page offers the demo account with a button that fills it in; that box
disappears once the demo account's password is changed or the account is turned off. Do one of those before real use.

### On the office PC

```powershell
npm install
npm run build
npm start         # Onboard on http://<this-PC>:4310, Certify on http://<this-PC>:4320
```

1. In **Settings → IT setup → Intern link address**, set the link address to this PC's network address (the page lists the ones it can see). Without it, links start with `localhost` and only open on that PC.
2. Allow ports 4310 and 4320 through Windows Firewall for the private network.
3. To keep it running after sign-out or a restart, start `npm start` from Task Scheduler at startup, or install it as a service (for example with NSSM).
4. If interns must reach their links from outside the office, put the apps behind HTTPS on a public address (reverse proxy or hosting) and set `APG_SECURE_COOKIES=1`.

| Setting | Default | What it does |
| --- | --- | --- |
| `APG_PORT` | `4310` | Port Onboard listens on |
| `APG_HOST` | `0.0.0.0` | Network interface (`127.0.0.1` keeps it to this PC) |
| `APG_DATA_DIR` | `./data` | Onboard's database, uploaded files and the bridge key |
| `APG_CERTIFY_PORT` | `4320` | Port Certify listens on |
| `APG_CERTIFY_HOST` | `APG_HOST` | Network interface for Certify |
| `APG_CERTIFY_DATA_DIR` | `./data/certify` | Certify's database and files |
| `APG_ONBOARD_URL` | `http://127.0.0.1:4310` | Where Certify's server reaches Onboard |
| `APG_CERTIFY_URL` | `http://127.0.0.1:4320` | Where Onboard's server reaches Certify |
| `APG_BRIDGE_KEY` | from `data/bridge.key` | The shared app key for the bridge (at least 16 characters) |
| `APG_BRIDGE_KEY_FILE` | `./data/bridge.key` | Where Certify reads the key when `APG_BRIDGE_KEY` is not set |
| `APG_SECURE_COOKIES` | off | Set to `1` when the apps are served over HTTPS |

Certificates made before the two apps were split move into Certify once with `npm run move-certificates`; it stops if
Certify already has certificates.

## Data, backups and privacy

Everything lives in the **`data/` folder**, which is in `.gitignore` and must never be committed:

| Path | Holds |
| --- | --- |
| `data/app.db`, `data/uploads/` | Onboard's database, every scan and issued document |
| `data/bridge.key` | The app key the two apps share |
| `data/certify/certify.db`, `data/certify/uploads/` | Certify's database, issued PDFs and signature pictures |

Each app backs up its own data from its **Settings** (admins only):

- **Download a backup**: one ZIP with a safe copy of the database and every stored file, taken while the app keeps running.
- **Save a copy every day to this folder**: daily ZIPs in a folder on the server PC (a synced or network drive is best), deleting the oldest beyond the number to keep.
- **Restore** by following the `READ ME.txt` inside the ZIP. Migrations bring an older backup up to date on start.

Removed files and deleted certificates can be brought back with **Undo** for 30 minutes, then are deleted for good.

Medical certificates and clearances count as sensitive personal information under the Data Privacy Act of 2012
(RA 10173). The system is built around that:

- Only signed-in HR accounts can open records and files. Passwords are stored as salted scrypt hashes; sessions last 12 hours, with a "Stay signed in" warning before they end.
- Files are never served as public links. Each upload is checked by its real content (PDF, JPG, PNG, WebP, Word), not its name, and stored under a random name (15 MB at most).
- Intern links can only add information and upload scans; they never send files back, and never overwrite details HR already set.
- Sign-in attempts and intern-link requests are rate-limited (ten wrong passwords lock out only that browser for 15 minutes), and writes from other websites are blocked.
- Deleting an intern record deletes its files; archiving hides the record but keeps it. Intern record numbers are never reused.

## Certificate templates

A template is a folder in [certify/certificate-templates/](certify/certificate-templates), rebuilt from APG's Canva
certificate design. The pages are A4 landscape (842 × 595 PDF points); `apg-artwork/` holds each Canva page with its
text and signature lines taken out, and the system draws those on top.

| Folder | Kind |
| --- | --- |
| `apg-completion` | `completion` |
| `apg-best-listing` | `best_listing` |
| `apg-best-inquiries` | `best_inquiries` |
| `apg-custom-individual` | `custom` |
| `apg-custom-group` | `custom` |

Each `template.json` names its `kind`, marks the default for that kind with `"default": true`, and sets:

- `background`: the artwork file (A4 landscape, at least 2526 × 1785 px).
- `fields`: the text drawn on top, each with position, width, alignment, font, size, colour, letter spacing and how many lines it may wrap to. Long text shrinks to `minSize` before it is flagged as too long; `**double asterisks**` make words bold.
- `signatures`: where the signature row sits and how it spreads out for one to four signatories.
- `defaultSignatories`: which signatories are ticked on a new certificate.

Field text can use these tokens: `{fullName}`, `{firstName}`, `{lastName}`, `{school}`, `{course}`, `{department}`,
`{requiredHours}`, `{completedHours}`, `{hours}`, `{startDate}`, `{endDate}`, `{He}`, `{he}`, `{His}`, `{his}`, `{him}`,
`{issueDate}`, `{issueDay}`, `{issueMonth}`, `{issueYear}`, `{awardPeriod}`, `{awardTitle}`, `{members}`,
`{employeeId}`, `{companyName}`, `{companyAddress}`.

The fonts in `certificate-templates/fonts/` are the ones the Canva design uses (Radley, Alice, Italianno and Arimo),
all under the SIL Open Font License. PDFs are drawn with pdf-lib from the same font files as the on-screen preview.

## Tech stack

| Layer | Technology |
| --- | --- |
| Screens | React 18, TypeScript, Vite, lucide-react (`client/`: `index.html` is Onboard, `certify.html` is Certify) |
| Servers | Node.js, Express, helmet, express-rate-limit, multer — Onboard in `server/`, Certify in `certify/` |
| Databases | SQLite built into Node (`node:sqlite`), WAL mode, numbered SQL migrations |
| PDFs | `pdf-lib` with `@pdf-lib/fontkit`; PDF.js in the browser for certificate pictures |
| QR codes | `qrcode` |
| Shared rules | Requirement list, statuses, hours and pace, validation, certificate text and layout (`shared/`), used by both servers and the screens |
| Tests | Vitest and supertest |
| Design | [DESIGN.md](DESIGN.md): the Alpha Premier gold-and-black look used by the attendance system |

## Roadmap

Planned in [docs/ONBOARD-CERTIFY-SPLIT.md](docs/ONBOARD-CERTIFY-SPLIT.md) and [docs/INTERN-BATCHES.md](docs/INTERN-BATCHES.md);
none of this is built yet.

| Feature | Description |
| --- | --- |
| Company-wide accounts | Sign in to both apps with APG Keystone accounts instead of local HR accounts |
| Live attendance data | Intern cards and hours read from Keystone instead of imported backups (read-only, never payroll) |
| Hosting decision | Office PC on the office network first; HTTPS if intern links must work from home |
| Certificates by batch | Tick a whole batch for their Certificates of Completion in Certify |

## Development

```powershell
npm run dev         # both apps, servers and screens, with live reload
npm run build       # screens into client/dist (Onboard) and client/dist-certify (Certify)
npm start           # both servers, serving the built screens (start:onboard / start:certify for one)
npm run seed        # demo data into an empty Onboard database
npm run typecheck   # shared, server, certify, client
npm test            # Vitest: shared rules, Onboard's API, Certify's API
```

`npm test` runs **143 tests** (71 for the shared rules, 48 for Onboard and 24 for Certify). Onboard's tests cover
sign-in, the checklist, uploads, intern links, imports, backups and the bridge; Certify's tests start a real Onboard and
issue a Certificate of Completion that then shows on the intern's record. Every test works in its own temporary data
folder.

```text
client/          React screens for both apps: src/ is Onboard (and the shared parts), src/certify/ is Certify
server/          APG Onboard's server: Express API, SQLite, file storage, intern links, imports, the bridge for Certify
certify/         APG Certify's server: certificates, templates and fonts, PDF drawing, signatories; talks to Onboard over the bridge
shared/          Requirement list, statuses, hours, validation, certificate tokens and text layout used by all of them
scripts/         Launchers that start both apps
docs/            The split plan, interns by batch, and README screenshots
data/            Databases and uploaded files (created at runtime, never committed)
```

## Contributing

1. Create a feature branch.
2. Keep the diff small and reuse the helpers in `shared/`.
3. Run `npm run typecheck` and `npm test`.
4. Never commit the `data/` folder, `.env` files or the bridge key.

<p align="center">
  <a href="https://github.com/raineer26/apg-onboarding-system">raineer26/apg-onboarding-system</a>
</p>
