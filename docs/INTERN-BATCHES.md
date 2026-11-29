# Interns by batch (HR's intern sheet)

Status: **built 2026-11-27** (data model, screens, sheet import). Suggested by HR and the IT Administrator: every
intern HR has ever had is recorded in APG Onboard by batch, with how their internship ended.

## 1. Where it came from

HR keeps a Google Sheet, "INTERNS ALPHA PREMIER GROUP", with one tab per batch (Batch 2 to Batch 10 so far, about 100
people) and a "Cleaners" tab (a weekly cleaning roster). Its columns grew over time:

| Sheet column | In APG Onboard |
|---|---|
| Tab name ("BATCH 8") | **Batch** on the intern (`batch`, a number) |
| NAME (one cell) | First, middle, last name and suffix (split on import) |
| SCHOOL | School (matched to known schools; "PUP", "JRU", "ICCT" and typos are recognised) |
| Start date / End date | Start and end dates |
| Schedule ("Mon-Fri", "Sat-Wednesday"; days only, no times) | **Work days** (`workDays`), the intern's availability: under their name on the Interns list, the OJT details tab and Edit profile; the pace and the estimated end date count only these |
| Total Hours Rendered | Required OJT hours (the sheet's numbers are the schools' requirements: 240, 300, 486, 600) |
| Endorsement Letter, Med Cert, Police Clearance, MOA (dates, "N/A") | The requirement's **Physical copy** with the **day it came in** (`receivedOn`); "N/A" marks it **Not needed** (`notNeeded`). MOA goes into the MOU requirement until HR confirms they are the same paper |
| Documents Issued (Proof of Completion) | A Certificate of Completion **given outside the system** (no PDF in Onboard) |
| Serial Number / ID Number (APG-2026-108) | APG ID (`employeeId`) |
| Notes/Remarks (completed, inc, terminated, complete/volunteer) | **Outcome** (Completed, Incomplete, Terminated) and **Remarks** |
| Row colours with the tab's legend (Batch 7 on: COMPLETED, INCOMPLETE / INCOMPLETE REQUIREMENTS, TERMINATED) | **Outcome** where Notes/Remarks is empty (Batch 9 has only colours) |
| Cleaners tab (weekly cleaning roster) | **Not kept** (HR, 2026-11-27: cleaning is not part of Onboard); the import lists the tab as not a batch |
| A value that cannot be read (a bad date, an incomplete APG ID) | Kept word for word in the intern's **Remarks** ("From the HR sheet: …") |

## 2. Decisions (user, 2026-11-27)

- Every batch is recorded, including those that finished. Interns whose internship has ended (an outcome is set) are
  **archived but still reachable**: pick their batch in the "which interns" dropdown beside the search on the Interns
  list (everyone in that batch, past interns included), or "Past interns" there, or search. Their status shows **Completed**, **Incomplete** or **Terminated**.
- The outcome HR sets shows instead of the worked-out status ("Finished"). Ended interns are not chased in Needs
  attention; Completed (or Finished) interns without a Certificate of Completion still are.
- **APG Onboard's own database is the record from now on**, built so it can move to Firebase later (section 4). The
  Google Sheet is imported once and **no longer used**, so everything in it is kept: every batch tab, the row colours,
  and any value the import cannot read (in the intern's remarks). The cleaners' roster is not kept. HR records new interns in
  Onboard. The import can be run again safely (it fills only what is empty, including the day a ticked physical copy
  came in, and never duplicates). Name spellings are not noted in remarks; only real disagreements are.
- Kept as they were: the CV requirement, contact details, course, gender and the intern link.
- Open with HR: is the sheet's MOA the same paper as Onboard's MOU?

## 3. What changed in the app

- **Profile**: Batch (a new intern starts in the newest batch), Work days (a button per day), and
  "How it ended": Outcome and Remarks.
- **Interns list**: beside the search, always shown, a "which interns" dropdown (Current interns, Past interns, All
  interns, Batch 10 … Batch 2, each with a count), then internship status and requirements; Group by batch (newest
  first) under More; the new statuses; Export to Excel with one tab per batch (like HR's sheet) or the interns shown
  (`POST /api/export/interns`, `server/src/exportXlsx.ts`).
- **Work days on the list** (2026-11-27): each row shows the days the intern can come in ("Mon–Fri"). A Schedule page
  was tried the same day and removed as unneeded.
- **The sheet is the source of truth** (HR, 2026-11-29): every record was checked against it; all 89 rows match. Only
  what the sheet (or the attendance system, for current interns) gives is kept: past interns have no course, role,
  He/She or contact details; Batches 2 and 3 have no APG ID or work days (work days are "not recorded", not Mon–Fri);
  no batch tab has a CV column; Batches 2–4 have no requirement columns. A requirement cell with a typo date
  ("002/19/2026", "Sept. 14 2027") counts as the paper being in, with no day. The Excel export leaves the unknown
  blank and adds the certificate and remarks columns.
- **Intern links for a whole batch** (2026-11-27): Interns list → Intern links makes each chosen intern's own private
  link at once (links still open are kept). Then Links (Copy link, Copy message per intern) or QR codes (scan off the
  screen, a big view one intern at a time, Save image per intern, or all of them in one picture). The printable QR
  slips were replaced by the picture on 2026-11-29.
  `POST /api/links/batch` (`{ internIds, days }`); the list's summaries carry `linkOpenUntil`. No general sign-up link
  (a shared link would let anyone reach another intern's record by typing their APG ID).
- **Suspensions** (2026-11-27, rare: after two or three lates): More → Suspend on the record (weekdays, first day, last
  day or until lifted, reason); a red Suspended line above the record's tabs with Lift, and a red "Suspended Tue" tag
  on the list. Lifting one that has started ends it yesterday; one not started is removed. Each is in the History.
- **Intern's record**: Batch and work days with the internship dates on the OJT details tab (the strip
  that held school, hours and dates is gone: school and course are under the name, hours in a chip at the top right before Intern link); Remarks
  above the tabs; on each requirement
  card the day its physical copy came in (set when ticked, editable) and, while nothing has come in, "Not needed for
  this intern" among the hover tools; on the Documents tab, "Already given" for a Certificate of Completion given
  before Onboard (with its day).
- **Earlier batches, physical copies only** (HR, 2026-11-27): scanned copies started with Batch 10, so interns in
  Batches 2–9 are asked for the physical copy alone; it completes the item. Settings → Requirements → "Scanned copies
  start with Batch" (migration `013_scans_from_batch.sql` set it to 10 here, where the earlier batches are on record).
  The sheet has no CV column, so past interns' CVs show as not submitted.
- **Settings → Backups and data → Import from the intern sheet**: choose the .xlsx (Google Sheets: File → Download →
  Microsoft Excel), check the preview, then import. Admins only; a backup is made first.
- **Server**: migrations `011_batches.sql`, `012_cleaning_days.sql`, `013_scans_from_batch.sql` and `014_drop_cleaning_days.sql` (cleaning was taken out the same day; a backup was saved first); `server/src/batches.ts` and `GET /api/batches`, `PUT /api/batches/:number`;
  requirement `PATCH` takes `receivedOn` and `notNeeded`; `PUT`/`DELETE /api/interns/:id/documents/coc/outside`; migration `015_suspensions.sql`, `POST /api/interns/:id/suspensions` and
  `POST /api/interns/:id/suspensions/:suspensionId/lift`, rules in `shared/src/suspensions.ts`.

## 4. Ready for Firebase

The company's systems are expected to move to Firebase. To make that a move rather than a rewrite:

- **The shared types are the contract.** `InternProfile`, `RequirementState`, `BatchInfo` and the sheet-import types
  (in `shared/`) describe every record with plain values: camelCase names, ISO dates (`2026-11-27`), string enums
  (`outcome`), a list of days (`workDays: ['mon', …]`), numbers. Nothing depends on SQLite.
- **Natural keys**: a batch is its number; an intern is matched by APG ID, the same key as Keystone's
  `keystone/apg/idreg/{APG-ID}`.
- **One place talks to the database** for these records: `server/src/records.ts` and `server/src/batches.ts`. The
  sheet import's parsing has no database in it; only its last step writes.

A Firestore layout that matches (for Deign / IT to adjust to Keystone's conventions):

| Firestore | Fields |
|---|---|
| `onboard/apg/batches/{number}` | `number`, `startsOn`, `notes`, `createdAt` |
| `onboard/apg/interns/{internId}` | the `InternProfile` fields (`firstName` … `employeeId`, `batch`, `workDays`, `outcome`, `remarks`, `requiredHours`, `completedHours`, `startDate`, `endDate`, `gender`), plus `archivedAt`, `cocOutside: { issuedOn }`, `createdAt`, `updatedAt` |
| `onboard/apg/interns/{internId}/requirements/{key}` | `submitted`, `originalReceived`, `receivedOn`, `notNeeded`, `variant`, `later`, `file` (Storage path) |
| `onboard/apg/interns/{internId}/suspensions/{autoId}` | `days` (`['tue']`), `startsOn`, `endsOn` (or null until lifted), `reason`, `createdAt` |
| `onboard/apg/interns/{internId}/activity/{autoId}` | `actor`, `action`, `createdAt` |
| Firebase Storage `onboard/apg/interns/{internId}/…` | scanned copies and issued PDFs (may need the paid Blaze plan) |

Moving means: an export script from SQLite to these documents, the two server modules above rewritten against
Firestore (or the client reading Firestore directly behind security rules), and sign-in through Keystone accounts
(see ONBOARD-CERTIFY-SPLIT.md, Step 2). Payroll and bank data are never part of it.

## 5. Later

- Certify: filter "Who receives it" by batch and tick a whole batch for their Certificates of Completion.
- "Download as HR sheet" (.xlsx, one tab per batch) if HR wants to keep the Google Sheet as a copy.
