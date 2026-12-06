# Splitting APG Onboard and APG Certify

Status: **Step 1 done (2026-11-24)**; Steps 2–5 not started. Facts about Keystone were checked against `Deign86/apg-keystone`
(`firestore.rules`, ADRs 0007, 0025–0030) and the attendance tracker's `docs/shared-backend.md` and
`docs/id-register.md` on the same day.

## 1. The decision

Today one app does two jobs: onboarding (profiles, requirements, hours, ID cards, intern links, schools) and
certificates (Completion, awards, custom certificates for events and for people who were never interns). They split
into two apps:

| APG Onboard keeps | APG Certify takes |
|---|---|
| Interns list, intern page, ID card, requirements, OJT hours, work days and suspensions | Certificates page and the certificate editor |
| Intern links (the intern's phone page, including required OJT hours, start date and work days; answers that differ from the record wait for HR to use or keep), Remind intern | Templates, signatories, signature pictures |
| Schools directory, attention strip, search | Batch prepare / issue / download (one PDF for printing, PDFs or pictures in a ZIP) |
| Attendance import (later: live sync), backups | Certificates for non-interns and groups |
| The **Certificate of Completion slot** on the intern's Documents tab (shows the issued PDF) | Making and issuing the CoC |

Why: certificates are a separate job with their own users and growth (Best in Listing, Best Group, Mr. and Ms. APG…).
Onboard gets smaller and calmer; Certify can grow without touching onboarding.

## 2. Where the data really lives (checked)

Keystone's Firebase project (`apg-keystone`, Firestore) holds, for interns:

| Collection | What it has | Who can read it today |
|---|---|---|
| `keystone/apg/idreg/{APG-YYYY-NNN}` | Every issued ID card: number, name (first, middle, last, suffix), title/role, `kind` (intern or employee), issue date | Keystone members and kiosk devices |
| `keystone/apg/att_users/{id}` | The attendance kiosk's people: name, department (role), gender, status, card | **Only an owner (CEO) or a kiosk device** |
| `keystone/apg/att_attendance/{id}` | One row per person per day: time in, time out, status | **Only an owner or a kiosk device** |
| `keystone/apg/att_payroll…` | Payroll rows | Owner or device (Onboard/Certify never need these) |
| `keystone/apg/attprivate_*` | TIN and bank account numbers, kept apart | Owner or device (**never** to be read by Onboard/Certify) |

What Keystone does **not** hold, so it stays in Onboard:

- **Hours as a total.** Keystone has daily time-in/time-out rows; "hours rendered" is worked out from them (Onboard
  already does this: 8:00–17:00 less the 12:00–13:00 lunch, at most 8 a day).
- **Required hours and end dates** (each school's own number; the intern can now give the hours, start date and work
  days on their link), **school, course, email, mobile, address, emergency contact**, the **requirements checklist and
  its files**, intern links.
- **ID card pictures.** They stay on the computer that made the card (ID Maker) and the kiosk; only the `.apbackup`
  carries them today.

So the source of truth is shared: **Keystone for who the intern is and their attendance; Onboard for everything about
their onboarding; Certify for certificates.** Certify needs facts from both (name and He/She from Keystone; school,
course, dates and hours from Onboard), so Certify asks **Onboard**, which already merges the two.

## 3. How it will look to HR

- **Keystone Home** gets two more logos: Onboard and Certify. Each opens its app in the browser (Keystone's
  connectors are shortcuts that open an app or a web address: ADR 0007).
- **Bookmarks work too:** for example `http://apg-office:4310` (Onboard) and `http://apg-office:4320` (Certify),
  or one address with `/onboard` and `/certify`.
- **One account for everything:** HR signs in to both with their **Keystone account** (the same email and password
  as Keystone, the same "forgot password" email). Keystone's User Accounts screen decides who may open which app,
  the way it already does for the attendance tracker (ADR 0030: a member document carries `attendanceAdmin`; the
  attendance app reads it at sign-in). Onboard and Certify would read `onboardAccess` / `certifyAccess` (or
  owner).
- **The two apps link to each other:** an intern's Documents tab has "Open in Certify"; a certificate in Certify
  links back to the intern's page in Onboard. When Certify issues a CoC, the PDF appears in the intern's record in
  Onboard by itself.

## 4. The steps

Each step is a separate piece of work with its own checks. Do them in order.

### Step 1 — Separate inside this project (no Keystone needed yet) — DONE 2026-11-24

Goal: two apps that run apart and talk only through a small API. HR sees two apps; nothing else changes.

**What was built** (differs from the plan below only in folder names, to keep the change small):

- `server/` is APG Onboard's server (port 4310, `data/app.db`); `certify/` is APG Certify's server (port 4320,
  `data/certify/certify.db`, its own uploads, templates and fonts). `client/` holds both apps' screens: `index.html`
  is Onboard, `certify.html` + `src/certify/` is Certify (5180 and 5181 while developing). `shared/` stays shared;
  the certificate layout code is there because Certify's screens and server both use it.
- **Bridge** on Onboard (`server/src/routes/bridge.ts`), key in the `X-APG-Bridge-Key` header, from `APG_BRIDGE_KEY` or
  `data/bridge.key` (made on Onboard's first start, read by Certify): `GET /api/bridge/interns` (names, employee
  IDs and role only, to pick from; no hours, school or dates),
  `GET /api/bridge/interns/:id` (profile without contact details), `GET` and `PUT /api/bridge/interns/:id/coc`.
- **Google reviews hold (added 2026-12-06):** Onboard owns the rule that a Certificate of Completion waits for the
  intern's Google reviews (table `intern_reviews`, migration 020; rule in `shared/src/reviews.ts`). The bridge's intern
  list and detail carry `reviewsHold` (`{ done, total }`, or null when nothing holds), which Certify shows in the
  picker and the editor and checks before issuing; `PUT …/coc` answers 409 with the reason if the reviews are not
  checked, so the rule holds even if Certify's own check is skipped. When interns move to Keystone, the review rows
  and this hold move with the intern record.
- **Sign-in:** Certify passes `/api/auth/state|login|logout|extend` through to Onboard with only the `apg_session`
  cookie, and checks each request's sign-in with Onboard (cached 15 seconds). A sign-in also carries the app key and
  the browser's address (`X-APG-Client-Address`), so Onboard's wrong-password limit counts each browser instead of
  locking out everyone signing in through Certify (added 2026-11-29).
- **Intern numbers:** Certify keeps certificates by Onboard's intern record number, so Onboard never gives a number
  out twice (the highest one given out is kept in the `lastInternId` setting, migration 016). Onboard also asks
  Certify's `GET /api/bridge/highest-intern-id` (with the app key) at start-up and every 30 minutes and never goes
  below it, so a restore of an older Onboard backup cannot hand out a number Certify already uses. Keystone's intern
  documents will need the same rule: IDs that are never reused.
- **Move script:** `npm run move-certificates` (`certify/src/moveFromOnboard.ts`), run on the demo data the same day
  (4 drafts). Onboard's old `certificate_docs` table is left in place, unused, until the move is checked; a later
  Onboard migration can drop it.
- **Onboard after the cut:** no Certificates tab, editor or signatories; Settings links to Certify's. The Documents
  tab keeps the Work Plan and Certificate of Completion slots with **Open in Certify**; awards link to Certify; "need
  certificates" opens Certify's "finished, not issued" list; old `/certificates…` addresses forward to Certify.
- **Backups:** each app backs up its own data folder (Certify got the same Settings panel and daily copies).
- **Checks:** 26 shared, 29 Onboard (incl. the bridge) and 17 Certify tests; Certify's tests start a real Onboard and
  issue a Certificate of Completion that then shows on the intern's Documents tab. Screens checked at 150%, 125% and
  phone width.

1. **Layout:** `apps/onboard` (today's server + client minus certificates), `apps/certify` (new server + client),
   `packages/shared` (types, dates, names). The certificate engine (`shared/src/certificate.ts`, templates, fonts,
   PDF code) moves to Certify.
2. **Certify's own database** (SQLite file): certificates, signatories, signature pictures, settings for company
   name/address on certificates. A one-time move script copies today's certificate rows and PDF files out of
   Onboard's database into Certify's.
3. **The bridge (Onboard's API for Certify)**, protected by an app-to-app key kept in each app's settings file:
   - `GET  /api/bridge/interns` and `/api/bridge/interns/:id`: what a certificate needs (full name, He/She, employee
     ID, school, course, start/end dates, hours rendered/required, internship status).
   - `PUT  /api/bridge/interns/:id/documents/coc`: Certify sends the issued Certificate of Completion PDF; it lands in
     the intern's Documents tab as today.
4. **Onboard after the cut:** no Certificates tab, no editor, no signatory settings. The intern's Documents tab keeps
   the CoC slot (status, eye, upload a signed copy) plus **Open in Certify**. "Needs a certificate" in the attention
   strip opens Certify.
5. **Sign-in for now:** both apps keep using Onboard's HR accounts (Certify checks the session with Onboard), so Step 1
   does not wait for Keystone. Step 2 replaces this.
6. **Checks before calling it done:** both apps start; all existing tests pass in their new homes; a new test issues a
   CoC in Certify and finds it on the intern's page in Onboard; the move script moves the old certificates with
   nothing lost; screenshots of both apps at 150%, 125% and phone.

### Step 2 — Keystone accounts (needs the Keystone owner)

1. **Keystone side (Deign / IT):** add `onboardAccess` and `certifyAccess` to User Accounts like `attendanceAdmin`;
   add two connectors (shortcuts) for the apps' addresses.
2. **Both apps:** sign in with Firebase Auth against `apg-keystone`, read the person's member document, allow owner
   or the matching flag; drop the local HR accounts. The Firebase web settings (project id, API key) go in each app's
   settings file, not in the code.

### Step 3 — Live data from Keystone instead of backups (needs the Keystone owner)

1. **Rules change in `apg-keystone`:** today only an owner or a kiosk device may read `att_users` and
   `att_attendance`. Onboard needs **read-only** access to `idreg` (intern cards) and those two collections, and
   **never** to `attprivate_*` or payroll. Proposal: an `apps/{uid}` list beside `devices`, readable like a device but
   with **no write** (a device can also write the attendance records, which Onboard must never be able to do).
   This is decided in Keystone's repo by its owner, with an e2e test there.
2. **Onboard sync** every few minutes: new intern cards in `idreg` (kind `intern`) appear in Onboard by themselves;
   role and He/She from `att_users`; hours from `att_attendance`, **reading only rows changed since the last sync**
   (Firestore's free plan allows 50,000 reads a day; re-reading every row every few minutes would pass that).
3. The `.apbackup` import stays for **ID pictures** until they are in Firebase too (Step 5).

### Step 4 — Where the apps run (decide before real use)

- **Office PC (recommended first):** both apps on the office computer, reached on the office network; Keystone's
  shortcuts open their addresses. Intern links then work only on the office Wi-Fi.
- **Interns opening links from home:** put the office PC behind HTTPS (for example a Cloudflare Tunnel) or move the two
  apps to a small cloud server. Not Firebase Hosting: these apps keep files and a database Firebase Hosting cannot run.

### Step 5 — Later, optional

- ID Maker (`Deign86/apg-id-creator`) also uploads each card's picture to Firebase Storage, so Onboard shows it
  without backups. Firebase Storage may need the paid Blaze plan.
- The intern turnover system as a third app on the same pattern.

## 5. Is it sound and doable?

**Yes, with two corrections to the assumption that Keystone already holds everything:**

1. Keystone holds identity and raw attendance, not onboarding details, totals, school hour requirements or pictures.
   Onboard stays the owner of those, and Certify reads them from Onboard.
2. Onboard cannot read attendance from Keystone today (rules allow only the CEO and the kiosk). Step 3 needs a small,
   read-only rules change that Keystone's owner must agree to.

Everything else uses patterns Keystone already has (shortcuts, Keystone sign-in with a member flag, devices that only
read).

## 6. Doing it with Fable

- **Step 1 can be one session.** It lives entirely in this repo and has tests. Give Fable this file and ask for
  **Step 1 only**, with the checks in Step 1.6 as the definition of done, one commit per part (layout, Certify
  database and move script, bridge, Onboard cleanup), and screenshots at the end. Review before merging.
- **Steps 2 and 3 are not one-shot work.** They depend on decisions and accounts outside this repo (Keystone's rules,
  Firebase users, the member flags). Do them as small sessions after Deign agrees, each with its own test.
- **Do not let an agent change `apg-keystone` or the attendance app on its own.** Changes there are proposed in their
  repos and decided by their owner (Keystone ADR 0004/0007 practice).
- Keep secrets out of prompts and commits: the app-to-app key, Firebase passwords and any service-account file go
  in settings files that are git-ignored.

## 7. The demo data (for the proposal), and what replaces it

The proposal runs on a copy of real data, loaded by hand on 2026-11-24. Nothing below is live yet.

| In the demo | Where it came from | What replaces it |
|---|---|---|
| 21 interns: names, employee IDs, roles, He/She, ID pictures | The attendance backup of 2026-11-23 (`.apbackup`, Settings → Attendance system) | Step 3: live from Keystone (`idreg`, `att_users`); ID pictures from Firebase Storage (Step 5) or by hand |
| Required hours, hours rendered, start dates | The INTERN DTR 2026 sheet (copy of 2026-11-24): each tab's TOTAL HOURS and COMPLETED HOURS, capped at the required hours; a future-dated day on one tab ignored | Read-only Sheets access, or live attendance from Keystone (and agree which total is official) |
| End dates | Finished interns: the day the sheet's running total reached their required hours. Others: an estimate from their pace | Stays: estimates are the intended behaviour; HR can fix a date |
| Schools and courses | **Real schools** for all 21 interns (set 2026-11-25): Pamantasan ng Lungsod ng Valenzuela 6, ICCT Colleges 6, Rizal Technological University 4, National University 3, Polytechnic University of the Philippines 2. Courses are still placeholders by role | The intern fills them in through their link, or HR types them |
| Requirement files for 13 interns | **Sample documents** made for the demo on 2026-11-25 (medical certificate, NBI or Police clearance, signed MOU, endorsement letter, CV), each page marked "SAMPLE", with fictional clinics, officers and coordinators and no contact details | The real scans |
| Contact details | Empty | The intern's link |

Nine interns' tabs had a COMPLETED HOURS figure that does not match the sum of their own day rows; the demo uses the
figure the tab shows. HR should check those tabs' total formulas (the names are in the DTR sheet, not kept here).

## 8. Open questions for HR / IT

- Which address will the apps use (office PC name or IP), and must intern links work outside the office?
- Who may open Certify: all HR, or only some? (Sets `certifyAccess`.)
- Should Certify also make certificates for **employees** (Keystone's `idreg` has `kind: employee` too)?
- Is Deign (Keystone owner) fine with the read-only `apps` accounts and the two member flags?
