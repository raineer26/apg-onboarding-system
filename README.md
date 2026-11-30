# APG Onboard and APG Certify

Two small web apps for APG HR, used side by side and signed in to with the same HR account:

- **APG Onboard** (port 4310): each intern's onboarding record, instead of Drive folders and Sheets: profile,
  requirements, OJT hours, ID card and intern links.
- **APG Certify** (port 4320): certificates: Certificates of Completion, awards and custom certificates, with their
  templates, signatories and signature pictures.

They are separate systems, each at its own address and showing only its own icon and name at the top left
(Onboard's company-issued magnifier with a person and a check, `client/src/assets/onboard-icon.png`; Certify's company-issued certificate,
`client/src/assets/certify-icon.png`). HR signs in once, on a sign-in page that carries the company's mark, and then
picks a system on **Choose a system** (`/systems` in either app). The grid icon (**Systems**) at the top right of every page goes back
to that choice without signing out, and buttons such as **Open in Certify** link the two directly. A link to a page
inside an app (an intern's record, for example) carries on to that page after sign-in instead of the choice. Certify reads interns from Onboard and files each Certificate of
Completion back onto the intern's record in Onboard (see [How the two apps work together](#how-the-two-apps-work-together)).
The plan for connecting both to APG Keystone later is in [docs/ONBOARD-CERTIFY-SPLIT.md](docs/ONBOARD-CERTIFY-SPLIT.md).

## APG Onboard

- **Intern profile**: name, school, course, contact details, emergency contact, role (e.g. IT / Marketing Associate, as
  in the attendance system), required and completed OJT hours, and start and end dates. The profile also
  supplies the details printed on the Certificate of Completion.
- **Requirements checklist**: Medical Certificate, NBI or Police Clearance, MOU, Recommendation or Endorsement Letter, and
  CV or Résumé, each a card with a **Scanned copy** and a **Physical copy** box:
  - **Scanned copy**: ticked when the scanned copy is in. The stored file is an eye icon: hover for its name, size and date,
    press to preview it; replace and remove appear when the card is hovered. Drop a file on a card to upload it.
  - **Physical copy**: ticked when the signed original is in the intern's file in the HR cabinet (the CV too).
  - **Earlier batches, physical copies only**: scanned copies started with Batch 10 (Settings → Requirements →
    "Scanned copies start with Batch"). Interns in earlier batches handed in physical copies only, so their cards have
    the Physical copy box alone and an item is complete once it is ticked; they are not counted under "missing scanned
    copies". A scan uploaded for one of them anyway shows on the card as a ticked Scanned copy line (with a tick box
    like every other card, for a uniform look), but only the physical copy counts. Batch 10, later batches and interns with no
    batch yet need both copies. Leaving the setting empty asks every batch for scanned copies.

  Each card's icon, top edge and status line are green when complete, amber when one copy is missing, and coral when
  nothing has come in; a line of five segments above the cards shows the whole checklist at a glance.
  There are no "date received" fields. Upload times are recorded automatically. **Upload several** (or dropping several
  files on the checklist) matches each file to a requirement by its name, e.g. "NBI Clearance - Ana.pdf", for HR to
  check before uploading.
- **From interns (the bell)**: a bell at the top right of Onboard counts what interns did through their links since
  this HR account last looked: files uploaded, details changed, "send later", submitted. Opening it lists the latest,
  newest first (the new ones highlighted), each opening that intern's record, and marks them as seen. Each HR account
  keeps its own place; HR's own changes do not ring it; the full history stays in the activity log. The count is
  checked every minute and whenever the window comes back into view. When an intern sends required OJT hours, a start
  date or work days that differ from what the record already has, the line says so ("Says their school requires 600 h
  of OJT; the record has 486 h") with **Use 600 h** and **Keep 486 h** under it; once answered it says which.
- **Intern list**:
  - A **Needs attention** strip, most urgent first, with every count shown (they wrap onto a second line only on a
    narrow screen):
    finished interns without a certificate, physical copies to collect, missing scanned copies, intern links about to stop,
    interns behind on hours, and internships ending within 30 days. An amber edge, a slow pulse and the number of
    interns flagged make it easy to notice. Each count filters the list (press it again to show everyone); hovering a
    count shows a small card with up to five names and why (for example which physical copies they owe).
  - Search (press `/`) and, beside it and always shown, three dropdowns: **which interns** (Current interns, Past
    interns, All interns, or one batch, newest first, each with a count; a batch shows everyone in it, past interns
    included, with their status), **internship status** (only the statuses someone in view has, each with a count:
    Ongoing, Upcoming, Hours done and No dates yet from the dates and hours, then Completed, Incomplete and Terminated
    as HR marked them; "Ending within 30 days" and "Behind on hours" are the Needs attention counts and show as a chip
    when on) and **requirements**. A small **More** button opens school,
    role and Group by. Changed filters show "Showing N of M" and **Clear all** under the row. Grouped, the whole list
    is put in group order before it is split into pages, so each heading shows the group's full count and a group
    that runs onto the next page starts it with "(continued)". The "copy missing" filters leave out interns whose
    internship HR marked as ended, matching the Needs attention counts that open them.
  - Each row shows the intern's name with their employee ID, role and the days they can come in ("Mon–Fri",
    from the HR sheet's Schedule column) underneath. The school is on the intern's record
    (and the list can still be searched, filtered and grouped by it). The Internship column shows the status only; the
    start and end dates are on the intern's record.
  - Grouping (by **batch**, newest first, or by status, school, role, start month or progress), sortable columns, and
    a **Checklist** view with one mark per requirement: a check when every copy is in, the name of the copy still
    missing ("Physical copy" or "Scanned copy"), "N/A" when it is not needed, or a cross when nothing has come in.
    Interns with everything in fold into one line at the bottom ("13 interns have everything in. Show them").
  - Long lists come in pages: 10 to a page, or 25 or 50 ("Show" under the list, remembered on that computer). The
    same goes for HR accounts, an intern's History, and the Activity log (25 to a page there).
  - **Export** to Excel (.xlsx): chosen batches with **one tab each** (oldest first, like HR's sheet; everyone in the
    batch, past interns included), or **only the interns shown on the list** in one tab. Each tab has a bold, frozen
    header row with filters, real dates (an estimated end date reads "(est.)"), work days, hours, the internship status,
    each requirement's status, the Certificate of Completion (Issued, or Given before Onboard) and the remarks. Only
    what the records hold goes in: a detail not recorded stays blank (for past
    interns, a checklist item never tracked is blank rather than "Not submitted"; work days the HR sheet did not give,
    as for Batches 2 and 3, are "not recorded"). Exports are noted in the Activity log.
  - Filters are kept in the address bar, so a filtered list can be bookmarked.
- **Suspensions** (rare: an intern who comes in late two or three times may not come in on certain weekdays for a
  while). On the intern's record, **More → Suspend**: tick the weekdays (e.g. Tue), the first day, the last day (or
  leave it empty until lifted) and a reason if wanted (e.g. "3 lates"). While it runs, or before it starts, a red
  **Suspended** line sits above the record's tabs with **Lift**, and the Interns list shows a red **Suspended Tue** tag
  on the intern's row. It ends by itself after the last day; lifting one that has started ends it yesterday (the days
  served stay on record), and lifting one that has not started removes it. Each is kept in the intern's History. It
  does not change the estimated end date: that follows the hours rendered, so days missed show there anyway.
- **Intern record**: the intern's **APG ID**. The front is the picture of their printed ID from the attendance system
  (or, until there is one, a drawn card in the same design). Click it to turn it over: the back, styled like the
  printed card's back, holds the contact details (mobile, email, address, emergency contact, He/She on
  certificates). The school and course are under the intern's name at the top; a small
  **hours chip** at the top right, before Intern link, shows hours rendered of required with a thin bar (it opens OJT
  details). Then three tabs:
  **Requirements** (a progress line and one card per requirement, plus a drop tile for several files), **OJT details**
  and **Documents**. OJT details starts with anything the intern sent through their link that differs from the record
  (required OJT hours, start date or work days), each with **Use** and **Keep** (the tab then reads "OJT details · 1 to
  check"), then the internship in one line (dates and status, batch, work days), then a ring with the progress as a percentage beside the hours remaining, and a **Pace** card (On track or
  Behind schedule, and the hours a work day needed to finish by the end date, or the intern's pace and estimated finish
  when there is no end date). Once the hours are complete, the Pace card becomes **Next step**, with **Open in
  Certify**. Once the Certificate of Completion is issued (or recorded as given), the next step is **Mark Completed
  and archive**: one button (after a confirmation) sets the Outcome to Completed and moves the record to Past
  interns, with Undo in the message; with the internship marked Completed, the card just says the certificate was
  issued or given. An intern past the end date with hours still short stays Ongoing ("The end date
  has passed with … still to go") and is not due a certificate; Needs attention lists them as "End date passed".
  Once HR marks how the internship ended (Completed, Incomplete, Terminated) without the hours done, there is no Pace card. **Update hours** sits on the
  same line as the tabs; HR types the hours rendered in hours and minutes, and the day they are counted **as of**
  (today unless the hours come from a sheet a few days old). The record shows "Hours as of …"; the pace, the hours
  a day needed, "behind schedule" and the estimated end date count from that day, so hours typed in late do not make
  an intern look behind. The attendance import sets it too. A **Print sheet** button gives a one-page summary for the intern's paper folder,
  matching the record: "Not needed" where no scanned copy was asked for (earlier batches) or a requirement is not
  needed, and a certificate given before the system as "Given (before this system)".
- **Interns by batch** (since 2026-11-27, from HR's intern sheet; see [docs/INTERN-BATCHES.md](docs/INTERN-BATCHES.md)):
  every intern APG has had is recorded, each in their **batch** (HR's intake groups: Batch 2, 3 … 10). An intern's
  profile also has their **work days** (Mon–Fri, or e.g. Sat–Wed; the pace and the estimated end date count only
  these), **remarks**, and **how the internship ended**: Completed, Incomplete or Terminated, shown
  as the status instead of "Finished" (green, amber, red). Ended interns are archived but stay reachable (Past interns,
  the Batch filter, search) and are not chased in Needs attention. On each requirement card the **Physical copy**
  keeps the day it came in (set when ticked, changeable), and a requirement can be marked **Not needed** for an intern
  (the sheet's N/A; counts as done). A Certificate of Completion given before APG Onboard can be recorded as **Already
  given** (with its day) on the Documents tab. APG Onboard's own database is now the record; the Google Sheet is no
  longer used.
- **Import from the HR intern sheet** (Settings → Backups and data, admins): the one-time move of HR's Google Sheet
  (File → Download → Microsoft Excel). The preview shows, per batch, who is new, who is already here (matched by APG
  ID) and what gets filled in; then **Import** makes a backup and saves it all at once. It reads every batch tab, the
  row colours of the sheet's legend (Completed, Incomplete, Terminated); other tabs, such as the cleaners' roster, are
  not read (cleaning is not kept in Onboard), and a value it cannot read
  is kept word for word in the intern's remarks. For interns already here it fills only what is empty (including the
  day a ticked physical copy came in) and notes in their remarks only where the sheet truly disagrees (for example a
  school written another way); name spellings are not noted. Running it again never duplicates.
- **End dates are estimates until fixed:** an intern's end date depends on how they report, so when HR has not set one,
  Onboard estimates it from the intern's own pace (hours so far over the work days since they started) and shows it as
  "Dec 3, 2026 (est.)" on the intern page, the print sheet and in Certify. The estimate moves as their hours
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
- **Schools** (no page of their own since 2026-11-26): each intern's school and course are on their record. The
  profile form suggests known schools as the name is typed, so a school is spelled the same way for all its interns.
  To see a school's interns, filter or group the Interns list by school, or find the school with Ctrl+K. (The OJT
  coordinator's details were taken off the screens on 2026-11-29: HR never used them and interns are not asked for
  them. The school list behind the suggestions still has those columns, all empty.)
- **Search everything**: press Ctrl+K to jump to an intern (by name, employee ID, school or course), a page, or a
  school (which lists that school's interns).
- **Top right of every page**, in both apps: **?** (Help), a gear for **Settings** (lit while Settings or the Activity
  log is open; Settings is no longer a tab), a grid for **Systems**, and the signed-in name, whose menu has **Sign out**.
  Neither app has section tabs: Onboard's home is the Interns list and Certify's is the certificate maker. Every page
  has its buttons on the title's line. Inner pages (an intern's record, a certificate, Settings and the Activity log) have a
  round **‹** Back button on the left of the title; hovering it says where it goes. Settings' goes to the page HR came
  from (for example "Back to Interns" or "Back to Juan A. Dela Cruz"), with its filters.
- **Reminders**: the submission-link dialog writes a ready-to-send message listing exactly what the intern still owes,
  with the link (**Copy message**, or **Copy link** for the link alone), and shows a QR code the intern can scan.
  Click the code to show it big on the screen for the intern to scan there; **Save QR image** saves it as a picture.
- **Guided tour** (both apps): the page dims, one part at a time is highlighted, and a short card says what it is for,
  with **Back**, **Next** and **Skip tour** (Escape also leaves; the arrow keys go back and forward). Onboard has a tour of
  the Interns page and of an intern's record; Certify of the Certificates page and of the editor. On a first visit a
  "New here?" tip under the **?** offers the tour; afterwards the **?** menu has "Take the tour of this page" and "How
  it works". Steps for things not on the page (such as the Previous / Next bar of a single certificate) are left out.
- **Easy to use**: the five "How it works" steps under the **?** (Help) any time, "?" tips that explain statuses, a **Larger text** switch in Settings (one choice for
  both apps, kept per computer), a Back link on inner pages, Undo after removing or replacing a file, and a warning
  with "Stay signed in" before the 12-hour sign-in ends.
- **Add intern** warns when someone with the same first and last name is already on the list (current or past),
  naming them with their batch and employee ID; **Add anyway** for a different person or someone coming back.
- **Accessibility** (2026-11-29): field and tick-box edges at 3:1 contrast or more; a clear focus ring in menus,
  the bell and date boxes; messages with Undo stay 20 seconds and pause while hovered or focused; the intern page
  moves focus to each new step's heading, links every field error to its field, and says "fix N fields" once
  instead of every field at once; the tour keeps Tab inside its card; Tab never leaves a field under the intern
  page's sticky bar; the record's tabs scroll sideways on a narrow phone; the header's pop-ups open across a phone
  screen. A missing ID picture shows the drawn ID instead of an empty box.
- **Two people at once**: Edit profile saves only the fields that were changed. If someone else changed one of those
  fields while the window was open, nothing is saved and the message names the field, so neither change is lost.
- **Asks before losing anything**: removing a scanned copy, an issued document or the ID picture, clearing "Already
  given", deleting a certificate in Certify or removing a signature picture first asks "Are you sure?" (Undo still
  follows where there is one). A form closed with unsaved changes (Edit profile, Add intern, Suspend, a school, HR
  accounts and passwords, Save as template) asks "Discard your changes?", and leaving Settings with unsaved changes
  asks "Leave without saving?"; closing or reloading the browser tab gets the browser's own warning.
- **Status words**: "Hours done" (was "Finished") means the required hours are complete and HR has yet to mark the
  internship Completed; Completed, Incomplete and Terminated are set in Edit profile → Outcome.
- **Quiet motion**: progress fills in when a page opens (the OJT hours ring counts up from empty, the hours bars and
  the checklist line grow in) and cards fade in one after another. Each lasts under a second, and all of it is off
  when the computer is set to reduce motion.
- **Admin and staff accounts** (Settings → HR accounts, used by both apps): staff do the daily work. Only admins can
  delete intern records, change Settings, manage accounts and make backups. There is always at least one admin.
- **Activity log**: every change across the system, with search and a filter by person (Settings → Activity log).
- **Company-issued documents** (the Documents tab): the Internship Work Plan and the Certificate of Completion. The
  Certificate of Completion is made in Certify (**Open in Certify**) and lands here by itself when issued; a signed scan
  can be uploaded instead. Below them, the tab lists the awards and other certificates the intern received in
  Certify, including group certificates they are a member of (read from Certify; each opens there).
- **Fits the screen**: laid out for a 1920×1080 laptop at 150%, with larger text and more room on bigger or 100%-scaled
  screens. Columns stack on tablets, and tables turn into cards on phones.
- **Intern links**: HR can send an intern a private link (the **Intern link** button on their record). There is no
  general sign-up link: each link opens one intern's own record only. For a whole batch at once, pick the batch in the
  Interns list's "which interns" dropdown and press **Intern links**: tick who gets one (links still open are kept, as
  a new one would stop them; archived interns cannot be ticked), choose how long new links work, then **Make links**.
  Ticked at first are the interns who still owe a requirement or a detail the link asks for (mobile number, school,
  course, emergency contact, required OJT hours, start date); the others say "Has everything in". A link works to the end of its last day in the
  office (Manila time), and that is the date shown everywhere.
  Each intern gets their own link (in their History). The window then shows either **Links**, with **Copy link** and
  **Copy message** per intern (no "copy all": each link is private and goes to that intern only), or **QR codes**:
  each intern's code with their name, to scan straight off the screen. Clicking a code shows it big, with Previous /
  Next (or the arrow keys) to go through the batch one intern at a time. **Save image** saves one intern's code as a
  picture, and **Save QR codes as a picture** saves all of them in one picture (names above, four to a row), to show
  or print. Nothing needs printing first.
  The intern opens a phone-friendly page in three steps:
  1. **Your details**: name, gender (required; sets He or She on the certificate), mobile, email, home address,
     emergency contact, school and course. Every field is checked as they type and again on the server: names in
     letters only, an 11-digit Philippine mobile number (typed any common way, saved as 0917 123 4567), a real email,
     a full address, and an emergency contact who is someone else. Names are tidied (capitals, spaces). **Save and
     continue** saves them. What they typed but did not save survives a reload or a wrong tap Back in the same tab
     ("We kept what you typed…", with **Start over**), and the browser warns before the tab is closed.
     Nothing typed is kept once the tab is closed, since some open the link on a shared computer.
     **Your internship**, in the same step: required OJT hours (set by their school), first day at APG and the days they
     report (a button per day, Mon–Fri at first). All three are needed to submit; hours above 0 with at most two
     decimals, a real date no more than a year ahead. The end date stays with HR. An answer fills the record only where
     it has nothing yet (work days: still the default Mon–Fri), or where the record still has the intern's own earlier
     answer, so they can fix a typo. Where HR, the HR sheet or the attendance system already set something else, the
     record keeps it and the answer waits for HR: the page says "Sent. HR will check it against your record", the bell
     and the record's OJT details show it with **Use** and **Keep**, and HR typing a value in the profile also settles it.
     Sending the record's value withdraws it; sending another replaces the one waiting.
  2. **Requirements**: each file is sent to HR the moment it finishes uploading, and its card turns green with
     "Sent to HR", the file name and the time. While sending, the card shows a progress bar with the percentage and a
     **Cancel** button; if nothing gets through for 45 seconds it stops and says so. A failed upload stays on the card
     with **Try again** (the same file goes again, no picking it twice) until it works or is dismissed. A big photo
     chosen with **Upload file** is made smaller first (as with Take photos), so it goes quickly and fits under 15 MB.
     **Take photos** snaps each page of a paper document and sends them as one PDF (up to 10 pages, said on the card
     before anything is sent). A paper that is not ready yet can be marked **I'll send this later**: the intern can
     still submit, HR's record shows "Intern will send it later", and sending the file later clears it. To submit,
     every requirement is either sent or marked for later.
  3. **Review and submit**: everything at a glance (with the internship, "HR will check it" beside any answer still
     waiting), a confirmation box, then **Submit to HR**. A confirmation screen
     shows when it was received. HR sees "submitted on …" in the Intern link dialog and in the record's history; if
     the intern changes something afterwards, the page asks them to submit again.

  The page is one centred column (phone first): a short greeting with the link's expiry date as a chip, a compact
  1-2-3 step bar, fields in titled groups (two per row at most on a laptop, one on a phone), requirement cards marked
  **Sent to HR**, **Will send later** or **Not sent yet**, and a sticky bar with Back and the next step.

  If the page cannot load (a dropped connection), it offers **Try again**. If the link has expired or was turned off,
  it says so and names whom to ask when HR has filled in **HR contact for interns** (Settings → Company).

  A link reaches only that intern's record, never shows any stored file, expires on a set date, and HR can turn it off
  at any time.
- **History**: every record keeps a log of who uploaded, ticked or changed what, and when.

## APG Certify

- **Certificates**: four kinds, using APG's own Canva designs (same artwork, fonts and layout).
  - **Certificate of Completion**: one per intern.
  - **Best in Listing** and **Best in Inquiries**: awards, given per period (e.g. "October 2026").
  - **Custom certificate**: free-hand, for events such as "Mr. and Ms. APG" or "Mr. Valentine". Pick the individual
    layout (award title, one name, citation) or the group layout (group name and its members). It can go to an intern
    or to anyone typed in. Its wording starts from the award or event typed (e.g. "In recognition of being named
    **Mr. Valentine**…"), ready to edit. The group layout lists its members from a members list: interns ticked from the
    list (their certificates then show on their Documents tab in Onboard) and names typed for anyone else.

  Certify's home is a certificate maker: **Make a certificate** shows the five designs (drawn with sample words); pick
  one, tick who receives it in the list of intern names and employee IDs (or type a name for a custom certificate),
  and the editor opens. Ticking a second intern turns it into several at once (see below). Below it, **Certificates made** lists every certificate with a search, a type
  filter and All / Drafts / Issued. Onboard's **Open in Certify** opens an intern's Certificate of Completion directly.
  Certify shows no internship details, hours or checklists: those stay in Onboard. In the editor the text fills itself in from the intern's profile in Onboard and Certify's Settings,
  including he/she wording from the intern's pronouns. HR can click any text to change it, make words bold, see the
  result live on the template, download the PDF, and issue it. An issued Certificate of Completion goes onto the
  intern's record in Onboard; awards and custom certificates are kept in Certify. The editor also has Undo/Redo
  (Ctrl+Z / Ctrl+Y) and zoom, and a deleted certificate can be put back with Undo for 30 minutes.

  Working with several at once:
  - **Make a copy** starts a new certificate with the same text changes and signatories, for another intern or the next
    event (e.g. next year's "Mr. Valentine").
  - **Tick several interns** when choosing who receives a Completion or award certificate: there is no separate
    "several" mode. One ticked intern opens the editor (**Open in editor**); two or more make one certificate each in one
    go (**Make 3 certificates**) and open the first in the editor with the others one **Next** away. **All shown**
    ticks everyone the search shows, and **Clear** unticks them. Only current interns are offered: past (archived)
    interns have left, so they are not picked for new certificates (decided 2026-11-29).
  - **Previous / Next in the editor**: certificates opened together are a set, like the pages of one job. The bar above
    the certificate shows "2 of 6", a list of the names to jump to (issued ones are marked), and Previous / Next
    (Page Up / Page Down). Changes are saved before moving, and after issuing one the message offers the next. A set
    is the ones just made together, the ticked rows (**Open ticked**), or otherwise the list as it was shown (its
    search, type and Drafts / Issued filter). It is kept in the address (`?set=4,9,12`), and Back still returns to the
    list in one step, with the ticks as they were left.
  - In **Certificates made**, tick rows for the bulk actions: **Open ticked** (go through them in the editor),
    **Set date given** (one date on every ticked draft; issued ones keep theirs), **Issue** (any that still need a
    detail, or whose text is too long to fit, are listed and not issued), **Download**, and **Delete** (with a
    confirmation, and Undo for 30 minutes).
  - **Download** (in the ticked bar) gives the ticked certificates three ways: **One PDF for printing** (all of them in
    one file, one certificate per page, in the order shown), **Separate PDFs (ZIP)** (one PDF each), or **Separate
    pictures (ZIP)** (one JPG each at print quality, 300 dpi, A4). Each file inside is named after the certificate and
    the person, like the PDFs: `Certificate of Completion - Juan S. Dela Cruz.jpg`, `Best in Listing - Juan S. Dela
    Cruz (November 2026).pdf`; the download itself is named after what they are, how many and the day:
    `Certificate of Completion - 4 for printing - 2026-11-30.pdf`, `Best in Listing (November 2026) - 3 pictures -
    2026-11-30.zip`, or `APG certificates - 6 PDFs - 2026-11-30.zip` for a mix. Issued certificates are downloaded as
    issued (a Certificate of Completion as filed on the intern's record in Onboard); drafts as they are now, marked
    `- draft`. Pictures are drawn in the browser from those same PDFs (PDF.js, loaded only when pictures are made), so
    they match the PDFs exactly. The editor's **More** menu has **Download as picture** for one certificate.
  - A certificate edited after it was issued shows **Changed since issued** in the list and a notice in the editor
    until it is issued again (changing it back to what was issued clears it), since the issued PDF has the earlier
    text.
  - When certificates span more than one year, a **year** filter (with counts) finds the ones given in a year.
  - An issued certificate keeps the name it was issued to, so the list still says whose it is if the intern is later
    deleted in Onboard.
- **Signature pictures**: admins can upload each signatory's signature in Certify's Settings (a PNG with a clear
  background is best). A certificate prints them above the names only when "Print signature pictures" is ticked; otherwise it is signed
  by hand.
- **Signatories**: HR-Marketing Officer, PRESIDENT/CEO, HR-Marketing Associate and IT Administrator, with their names
  pre-filled. Names and roles can be changed in Certify's Settings. Each certificate has a tick box per signatory, and the
  signature row spreads itself out for one to four of them. Names, roles and order can also be changed for one certificate only.
- **Filled in from the profile**: the ID at the top left of a certificate is the intern's **Employee ID** (e.g.
  `APG-2026-108`, the same ID as in the attendance system), and the He/She wording follows the intern's pronouns. Both
  are kept on the profile; each intern's Employee ID is unique and is how the attendance connection will find them.
- **Save as template** (the editor's More menu): keeps a certificate's design, wording and signatories under a name,
  without the person's name, employee ID or members. Saved templates appear under **Your templates** on the
  Certificates page, drawn like the designs, and start new certificates the same way.
- **Names typed by hand are tidied**: extra spaces go; a name typed all in small letters or all in capitals gets its
  capitals ("juan s dela cruz jr" becomes "Juan S. Dela Cruz Jr."), and so do slips like "maria SANTOS", while
  deliberate spellings stay ("Juan dela Cruz", "McDonald"). Titles and group names typed in small letters are
  capitalized too ("best team of the year" becomes "Best Team of the Year"); capitals in titles are kept (IT, APG).
- **Long lists** come in pages: 10 to a page, or 25 or 50. "Your templates" shows one row, with "Show all" when there
  are more.
- **Backups**: Certify's own, in its Settings (download, or a copy every day to a folder), like Onboard's.

## How the two apps work together

- **Interns live in Onboard.** Certify keeps no copy: it asks Onboard for the list of names and employee IDs to pick
  from, and only when a certificate is drawn, for that one intern's details (He/She, school, course, role,
  dates, hours). Contact details, papers and links never leave Onboard.
- **The bridge** is a few addresses on Onboard (`/api/bridge/…`) that only Certify's server can use: it sends an app
  key that browsers never see. Onboard makes the key on first start (`data/bridge.key`) and Certify reads the same
  file; on separate computers, give both apps the same `APG_BRIDGE_KEY`.
- **Issuing a Certificate of Completion** in Certify sends the PDF over the bridge: it appears on the intern's
  Documents tab in Onboard, and their history says who issued it.
- **Sign-in** (for now): HR accounts are kept in Onboard. Certify passes sign-in through to Onboard and asks it who the
  browser's sign-in belongs to, so one sign-in opens both. Connecting to APG Keystone accounts is Step 2 of
  [the split plan](docs/ONBOARD-CERTIFY-SPLIT.md).
- **Links between them** use the same computer name with the other app's port (5180/5181 while developing,
  4310/4320 installed). A build can point elsewhere with `VITE_ONBOARD_URL` / `VITE_CERTIFY_URL`.

Only HR accounts can sign in to either app. The look follows [DESIGN.md](DESIGN.md), the Alpha Premier gold-and-black design used
by the attendance system.

## Stack

This uses the same tools as the Alpha Premier attendance system, minus the desktop shell:

| Layer | Technology |
| --- | --- |
| Screens | React 18, TypeScript, Vite, lucide-react (`client/`: `index.html` is Onboard, `certify.html` is Certify) |
| Servers | Node.js, Express, helmet, express-rate-limit, multer: Onboard in `server/`, Certify in `certify/` |
| Databases | SQLite built into Node (`node:sqlite`), WAL mode, numbered migrations: `data/app.db` (Onboard), `data/certify/certify.db` (Certify) |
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
npm run dev       # Onboard on http://localhost:5180 and Certify on http://localhost:5181 (servers on :4310 and :4320)
```

Certificates made before the split (in Onboard's old Certificates page) move into Certify once with
`npm run move-certificates`. It copies every certificate, the PDFs of issued awards, the signatories and their
signature pictures, and stops if Certify already has certificates.

On a fresh install with no seed, the first visit asks you to create the first HR account. After `npm run seed`, the
sign-in page shows the demo account's email and password, with a button that fills them in (they are set in
[server/src/demo.ts](server/src/demo.ts)). That box disappears by itself once the demo account's password is changed or
the account is turned off in Settings. Do one of those before real use.

### On the office PC

```powershell
npm install
npm run build
npm start         # Onboard on http://<this-PC>:4310 and Certify on http://<this-PC>:4320
```

1. In **Settings → IT setup → Intern link address**, set the link address to this PC's network address. The page lists the
   addresses it can see. Without it, links start with `localhost` and only open on that PC.
2. Allow ports 4310 (Onboard, also used by intern links) and 4320 (Certify) through Windows Firewall for the private
   network.
3. To keep it running after sign-out or a restart, start `npm start` from Task Scheduler at startup, or install it as a
   service with a tool such as NSSM.
4. If interns must reach the links from outside the office, the system needs to sit behind HTTPS on a public address
   (reverse proxy or hosting). In that case, set `APG_SECURE_COOKIES=1`.

| Setting | Default | What it does |
| --- | --- | --- |
| `APG_PORT` | `4310` | Port Onboard listens on |
| `APG_HOST` | `0.0.0.0` | Network interface (`127.0.0.1` keeps it to this PC) |
| `APG_DATA_DIR` | `./data` | Where Onboard's database and uploaded files are kept |
| `APG_CERTIFY_PORT` | `4320` | Port Certify listens on |
| `APG_CERTIFY_DATA_DIR` | `./data/certify` | Where Certify's database and files are kept |
| `APG_ONBOARD_URL` | `http://127.0.0.1:4310` | Where Certify's server reaches Onboard |
| `APG_BRIDGE_KEY` | from `data/bridge.key` | The app key for the bridge; the same on both apps (at least 16 characters) |
| `APG_BRIDGE_KEY_FILE` | `./data/bridge.key` | Where Certify reads the key when `APG_BRIDGE_KEY` is not set |
| `APG_SECURE_COOKIES` | off | Set to `1` when the apps are served over HTTPS |

## Data, backups and privacy

Everything lives in the **`data/` folder**: Onboard's `app.db` and `uploads/` (every scan and issued document),
`bridge.key`, and Certify's `certify/` folder (`certify.db` and its `uploads/`). The folder is in `.gitignore` and must
never be committed.

Each app backs up its own data from its **Settings** (admins only):

- **Download a backup** gives one ZIP with a safe copy of the database and every stored file, taken while the system
  keeps running.
- **Save a copy every day to this folder** keeps daily ZIPs in a folder on the server PC (a synced company drive or a
  network drive is best) and deletes the oldest beyond the number to keep.
- To restore, follow the `READ ME.txt` inside the ZIP. For Onboard: stop both apps, move `app.db`, `app.db-wal`,
  `app.db-shm` and `uploads/` out of `data/` (into `data/onboard-old`), put the ZIP's `app.db` and `uploads/` in
  `data/`, and start again. Leave `data/certify/` and `data/bridge.key` alone: they are Certify's data and the key the
  two apps share. For Certify: set `data/certify/` aside and put the ZIP's `certify.db` and `uploads/` in a new
  `data/certify/`. Migrations bring an older backup up to date on start.
- Cancelling a download in the browser stops the backup and removes its temporary copy of the database; the activity
  log notes the cancelled download.

Removed files (Onboard) and deleted certificates (Certify) stay restorable with Undo for 30 minutes, then are deleted
for good. So does a file that was replaced by a new upload (on the record, in Documents, and in Upload several):
Undo puts the earlier file back, and the new one goes to the trash in its place.

Medical certificates and clearances count as sensitive personal information under the Data Privacy Act (RA 10173).
The system is built around that:

- Only signed-in HR accounts can open records and files. Passwords are stored as salted scrypt hashes, and sessions end
  after 12 hours.
- Files are never served as public links. Each one is checked by its real content (PDF, JPG, PNG, Word) before it is
  stored under a random name.
- Intern links can only add information and upload scanned copies. They never send files back. Internship details HR
  already set are never overwritten from a link: a different answer waits for HR to use or keep.
- Sign-in attempts and intern-link requests are rate-limited, and writes from other websites are blocked. Ten wrong
  passwords lock out only that browser for 15 minutes; sign-ins through Certify count per browser too (Certify passes
  the browser's address to Onboard with the app key, and Onboard ignores that address without the key).
- Deleting an intern record deletes all of its files. Archiving hides the record but keeps it.
- Intern record numbers are never used twice. Certify knows interns by this number, so a deleted intern's number is
  never given to someone new (the highest number given out is kept in Onboard's settings). Onboard also asks Certify
  for the highest number its certificates name (at start-up and every 30 minutes), so this holds even after Onboard
  is restored from an older backup.

## Certificate templates

A template is a folder in [certify/certificate-templates/](certify/certificate-templates). The five templates there are
rebuilt from APG's Canva certificate design:

| Folder | Kind | Canva page |
| --- | --- | --- |
| `apg-completion` | `completion` | Certificate of Completion |
| `apg-best-listing` | `best_listing` | Best in Listing |
| `apg-best-inquiries` | `best_inquiries` | Best in Inquiries |
| `apg-custom-individual` | `custom` | Same layout as the award pages, worded from the award title |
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

`{fullName}`, `{firstName}`, `{lastName}`, `{school}`, `{course}`, `{department}`, `{requiredHours}`,
`{completedHours}`, `{hours}` (completed hours, or the required hours if no completed hours are entered yet),
`{startDate}`, `{endDate}`, `{He}`, `{he}`, `{His}`, `{his}`, `{him}` (from the intern's pronouns), `{issueDate}`,
`{issueDay}` (e.g. 22nd), `{issueMonth}`, `{issueYear}`, `{awardPeriod}`, `{awardTitle}`, `{employeeId}` (blank for someone outside the intern list),
`{companyName}`, `{companyAddress}`.

The fonts in `certificate-templates/fonts/` are the ones the Canva design uses (Radley, Alice, Italianno and Arimo),
all under the SIL Open Font License.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Both apps, servers and screens, with live reload |
| `npm run build` | Builds the screens into `client/dist` (Onboard) and `client/dist-certify` (Certify) |
| `npm start` | Runs both servers, which also serve the built screens (`start:onboard` / `start:certify` for one) |
| `npm run seed` | Adds demo data to an empty Onboard database |
| `npm run move-certificates` | One-time move of certificates made before the split, from Onboard into Certify |
| `npm test` | Shared-rule tests, Onboard's API tests (sign-in, checklist, uploads, links, the bridge) and Certify's (run against a real Onboard) |
| `npm run typecheck` | TypeScript checks for all four packages |

## Layout

```text
client/    React screens for both apps: src/ is Onboard (and the shared parts), src/certify/ is Certify
server/    APG Onboard's server: Express API, SQLite, file storage, intern links, the bridge for Certify
certify/   APG Certify's server: certificates, templates, PDF generation, signatories; talks to Onboard over the bridge
shared/    Requirement list, statuses, certificate tokens and text layout used by all of them
scripts/   Launchers that start both apps
data/      Database and uploaded files (created at runtime, not committed)
```
