# An index that is up to date on every device: design

Date: 25 December 2026. Asked for: "ensure that the index updates as notes are inserted or updated or deleted, so that it
is always up-to-date. Lock it if not enough memory or CPU is available. Always keep the iPad constraints in mind."
The iPad is the 2025 model: A16, 6 GB.

## What happened before (0.3.0)

| Event | Computer that keeps the index | iPad, and a computer that only reads |
|---|---|---|
| Note created or edited | computed 30 s after the last edit, files written | nothing, except for the note on the screen. Search and the lists of other notes do not know it until the computer has computed it and two syncs are done |
| Note deleted | gone from all lists at once, from the files after 30 s | gone from all lists at once |
| Note renamed or moved | missing in all lists for 30 s, then there under its new name | missing in all lists until the computer has computed it and two syncs are done |
| `a.md` renamed to `a.txt` | hidden, but in the files until the next start | hidden |
| Changed while Obsidian was closed | found at the next start: all notes are read and compared | nothing |
| Topics page: links | as in the table, written with each task | as in the table, so as old as the last sync |
| Topics page: similar notes of a new note | none until the next map | none until the next map |

## What happens now

1. **Every device follows every change.** A device that reads the index lays its own entries over it, in memory: the notes
   that are newer here than in the files. It never writes into the vault, so there is nothing to sync and no conflict.
2. **A new name counts at once** on every device: the entry moves in memory, and the text is compared 30 s later.
3. **Links on the Topics page are the ones Obsidian has now**, on every device. The table is only used while Obsidian has
   not finished resolving links.
4. **A note without a stored similar pair gets its similar lines at once**, worked out from the index when the page asks.
   The same goes for notes with an entry of this device. At most 100 notes, newest first; the others keep the table.
5. **Pairs and links of notes that are gone leave the table** with the next write.

## The entries of this device (`src/index/own-notes.ts`)

For readers only. They are laid over the entries of the files.

- **What is looked at.** Notes with an event (created, edited, renamed), 30 s after their last one. When more than five
  come within 30 s, a sync is running, and the index files may still come: then 30 s after the last event of all, and
  five minutes at most. At the start: notes that were waiting when the app ended, and notes with a modification time
  after the last time this device was watching. The very first time: notes that are newer than the index file they are in,
  and notes that the index does not have. Not all notes: reading 3,300 notes in one second made the memory of WebKit
  jump from 350 to 919 MB, because preparing a note leaves about 300 KB of short-lived text.
- **Reading comes first and costs no model.** The note is read, prepared and compared. The same as in the files, which is
  hashes, lines, weights and words: the own entry goes. The same as the own entry: nothing to do. All sections known,
  from anywhere in the index: a new entry without computing. Only then the model is asked, for the sections that are
  missing. After every 10 ms of work there are 50 ms of rest, so that WebKit can give memory back.
- **Newest first**, one section at a time, and after each one a rest as long as the work took. A question typed by the
  user goes in between, so it waits for one section at most.
- **The text of now decides.** A note that was edited, renamed or deleted while it was computed is looked at again. A note
  that cannot be read stays on the waiting list.
- **The files win when they say the same.** After sync brought other files, all own entries are looked at again.
- **Between two starts** the own entries, the waiting paths and the time are kept in the app's own database (IndexedDB,
  `src/index/device-record.ts`), outside the vault. So nothing is computed twice, also when the computer is off for weeks
  and iPadOS ends the app often. Without that database the plugin works, and computes them again.
- The note on the screen is computed at once, as before. Its entry now counts for the other lists and the search too.
- Without any index here, nothing is done. The whole vault is never computed on such a device.

## When the work is locked (`src/index/guard.ts`)

WebKit does not tell a page how much memory or battery is left, so the guard works with what can be known:

| Lock | Rule | Ends |
|---|---|---|
| App not visible | stop after the section at work, and end the worker with the model | when the app is in front again |
| Memory | a mark is set before the work, and taken away after it, when the app is hidden and when the plugin closes. When the mark is still there at the next start, the app was ended during the work | after 24 hours, or with the switch in the settings |
| CPU | 3 minutes of computing in an hour, counted from the start of the app, and 5 s at most for one text, so that a sleeping device does not use it up. A slow or hot device gets less done in it | after the hour |
| Too much | 200 notes that need the model at once, or 500 own entries | when the computer has taken some over |
| User | a switch in the settings, per device | |

Whatever is locked waits for the computer, as in 0.3.0. The settings page says how many notes were worked out here, how
many wait, and why.

One worker, as before: 55 MB while it works. There is no lock while the Topics page is open: the peak was 75 MB above the
page alone, and the memory came back.

## Role change

A computer can be switched between keeping and reading. The own entries are taken away first, in both directions. A
computer that starts to keep then compares the entries of the files with all notes and writes the files. Work that was
queued for one role does not run in the other.

## Rejected

- **The iPad writes the index files too.** Two writers for the same files mean conflicts in every sync.
- **The table gets a time or a hash per note**, so that a reader sees which notes are stale. Costs an upload with every
  edit, also when no text changed. Events, the waiting list and the modification time find the same notes.

## Checks and results

- Unit tests first: every event on both roles, locks, a refresh in the middle of the work, role change, restart.
- iPad engine (WebKit with the mobile app's files) with a copy of the vault, 3,300 notes:
  - moved folder of 8 notes: listed under the new names at once; deleted note: gone at once;
  - new and edited notes: found by their new text after 30 s, 4 texts in 145 ms;
  - restart of the plugin: the entries are there again, nothing is computed twice, no file in the vault is written;
  - first start: no note is read, peak 359 MB;
  - 1,000 changed notes: compared in 0.6 s, 297 to 383 MB and back to 311 MB;
  - 74 sections with the Topics page open: 9 s, 393 to 467 MB, 363 MB after the worker ended;
  - app hidden in the middle of the work: no more texts, the mark is gone, memory falls at once; work goes on when it is
    back, and no section is computed twice.
- Desktop copy: the same events, and only the changed index files are written.
