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
4. **A note that is not on the stored map gets its similar lines at once**, worked out from the index when the page asks.

## The entries of this device (`src/index/own-notes.ts`)

For readers only. `own` holds path to entry, `base` holds what the files have for the same path.

- **What is looked at.** Notes with an event (created, edited, renamed), 30 s after their last one. When more than ten
  wait, 30 s after the last event of all: a sync is running, and the index files may still come. At the start: notes that
  were waiting when the app ended, notes with a modification time after the last time this device was watching, and notes
  that the index does not have. The very first time: all notes, once.
- **Reading comes first and costs no model.** The note is read, prepared and compared: the same as in the files: the own
  entry goes. The same as the own entry: nothing to do. All sections known, from anywhere in the index: a new entry
  without computing. Only then the model is asked, for the sections that are missing.
- **Newest first**, one section at a time, and after each one a rest as long as the work took. A question typed by the
  user goes in between, so it waits for one section at most.
- **The files win when they say the same.** After sync brought other files, all own entries are looked at again.
- **Between two starts** the own entries, the waiting paths and the time are kept in the app's own database (IndexedDB),
  outside the vault. So nothing is computed twice, also when the computer is off for weeks and iPadOS ends the app often.
- The note on the screen is computed at once, as before. Its entry now counts for the other lists and the search too.
- Without any index here, nothing is done. The whole vault is never computed on such a device.

## When the work is locked (`src/index/guard.ts`)

WebKit does not tell a page how much memory or battery is left, so the guard works with what can be known:

| Lock | Rule | Ends |
|---|---|---|
| App not visible | stop after the section at work, and end the worker with the model | when the app is in front again |
| Memory | a mark is set before the work and taken away after it. When the mark is still there at the next start, the app was ended during the work | after 24 hours, or with the switch in the settings |
| CPU | 3 minutes of computing in an hour. A slow or hot device gets less done in it | after the hour |
| Too much | 500 own entries | when the computer has taken some over |
| User | a switch in the settings, per device | |

Whatever is locked waits for the computer, as in 0.3.0. The settings page says how many notes were worked out here, how
many wait, and why.

One worker, as before: 55 MB while it works.

## Role change

A computer can be switched between keeping and reading. When it starts to keep, the own entries are taken away first,
so that the entries of the files are compared with the notes and the files are written.

## Rejected

- **The iPad writes the index files too.** Two writers for the same files mean conflicts in every sync.
- **The table gets a time or a hash per note**, so that a reader sees which notes are stale. Costs an upload with every
  edit, also when no text changed. Events, the waiting list and the modification time find the same notes.
- **Similar lines of edited notes at once.** Their dots and lines are those of the last map, on every device. Search and
  lists do not use them.

## Checks

- Unit tests first: every event on both roles, locks, a refresh in the middle of the work, role change, restart.
- iPad engine with a copy of the vault: create, edit, rename, move a folder, delete, restart. Memory with and without the
  work, also with the graph open. No file in the vault is written by the plugin.
- Desktop copy: the same events, and the files afterwards.
