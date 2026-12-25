# Kindred Notes

An [Obsidian](https://obsidian.md) plugin that finds notes with a similar meaning. It works offline: there is no
account, no paid version and no network code in it.

- **Related notes** in a side panel: a small graph and a list with scores. A row opens to show the passage that fits
  best. The same list can also stand at the bottom of every note.
- **Search by meaning** in the same panel: ask a question, or type a few words. Exact names are found as well.
- **Graph of all notes**, in two modes: **Links** shows the links between notes as Obsidian's own graph does, and
  **Topics** is a map where similar notes lie near each other and form groups with names, with links and arrows drawn
  between them.
- **Search for AI agents**: if the plugin "Local Vault MCP" runs, its server gets two more tools, `semantic_search`
  and `find_related_notes`. The access rules of that plugin apply to them.

## Computers compute, tablets and phones read

One computer keeps the index. It uses the graphics chip (WebGPU, which is Metal on a Mac) when there is a lot to do,
and otherwise the processor. The index is a set of small files in the plugin's folder, so the sync that carries your
vault also carries the index, the map and the table of links and similar notes.

Phones and tablets never write the index and never make the map. They read the map and the table, and compute only the
words you search for and the notes that changed there (see below). A tablet or a phone shows no map before the
computer that keeps the index has run version 0.3 or later once.

With 3,300 notes, the first index takes about a minute on an M2 Max with its graphics chip, and about seven minutes
without it. After that, only what changes is computed.

## When notes change

The index follows your notes on every device. Nothing has to be started by hand.

| What happens to a note | What the plugin does |
|---|---|
| Created or edited | It is found by its new text half a minute after the last edit. The note on the screen does not wait |
| Renamed or moved, also with its folder | It counts under its new name at once |
| Deleted | It is gone from the lists, the search and the map at once |
| Links added or taken away | The Topics page shows the links that Obsidian has at that moment |
| Changed while Obsidian was closed | It is found at the next start, by the time in the file |

The computer that keeps the index writes these changes to the index files, and sync carries them on. A device that only
reads the index keeps them for itself until then: it works out the changed notes and lays them over the index it has.
It writes nothing into the vault for this, so there is nothing to sync and nothing that can conflict. When the index of
your computer has the same text, it takes over again.

A tablet has little memory and a battery, so this work has limits there:

- Notes are first compared with the index, which needs no model. Only sections that are new are computed, newest note
  first, one section at a time, with a rest after each that is as long as the work took.
- It works only while Obsidian is in front, and at most about three minutes in an hour.
- If Obsidian is ended in the middle of the work, which is what iPadOS does when memory runs out, the work stops for a
  day. The switch in the settings starts it again at once.
- When more than 200 notes need computing, for example after an import, or 500 notes are newer here than in the index,
  they are left to the computer.
- A question that you type goes in between.

In a test with 3,300 notes and the page of topics open, computing 74 sections took nine seconds and 75 MB of memory,
which was given back after it. The settings page says how many notes are newer on the device than in the index, how many
wait, and why. The switch "Work out changed notes on this device" turns the work off.

## Memory on tablets and phones

iPadOS ends an app that uses too much memory, so the plugin keeps its share small. The Links page has the look and the
controls of Obsidian's graph and is drawn by it, but its dots, lines and labels are made of lighter parts, and they are
given back when the page closes. In a test with 3,300 notes, the page needs about a quarter of the memory of
Obsidian's own, and a frame half the time. What a tablet or a phone does differently from a computer:

- Lines have no extra smoothing by the graphics chip, so thin lines look a little softer, and
  the thin ring around the note under your finger a little harder.
- The graph keeps up to 100 titles outside the screen ready, a computer 400. When you move far, titles are drawn again.
- The search needs about 55 MB while it is loaded. It goes 15 seconds after the last question, or at once when you leave
  the app; a computer waits a minute. The next search then takes a tenth of a second longer.

## Install

The plugin is not in Obsidian's plugin list. There are two ways to get it:

- With [BRAT](https://github.com/TfTHacker/obsidian42-brat): run its command "Add a beta plugin for testing" with
  `takenagain/kindred-notes`. BRAT also brings new versions.
- By hand: copy `main.js`, `manifest.json` and `styles.css` of the
  [latest release](https://github.com/takenagain/kindred-notes/releases/latest) into the folder
  `.obsidian/plugins/kindred-notes/` of your vault.

Either way, copy the model once: [`model/leaf-ir-256.bin`](model/leaf-ir-256.bin) (24 MB, with its own
[licence](model/LICENSE)) goes into the same folder. Then switch the plugin on in Obsidian's settings.

Do this on the computer that keeps the index. Your sync has to include the folder `.obsidian/plugins/`: it carries the
model and the index to the other devices. There, sync first and then switch the plugin on.

## Graph

The page has two modes, switched with the buttons at the top left. The mode used last on a device opens first, Links
the first time.

- **Links** is Obsidian's own graph page, with its filters, groups, display, forces and time-lapse. The plugin opens it
  and gives it lighter parts to draw with. It works with the core plugin "Graph view" switched off as well: the settings
  then come from the vault's `graph.json`. If a future Obsidian does not offer its graph to other plugins, the page says
  so, and Topics still works.
- **Topics** colours the notes by topic, by smaller topic or by folder. A line is a link, with an arrow from the note
  that has the link to the note it points to. Similar notes are thin lines without arrows. The first view leaves room
  for the controls, so no name lies under them. The search field at the top right lights the notes that answer a
  question, with their count.
  - Point at a note: its lines stay, the rest steps back, and the titles of up to 12 neighbours show.
  - Hold Cmd or Ctrl and point at a note, here or in Links: Obsidian's page preview opens, as in its own graph. To
    have it without the key, switch off "Kindred Notes graph" and "Graph view" in Settings → Page preview.
  - Click opens the note in the same tab, as Obsidian's graph does. Cmd or the middle button opens it in a new tab.
    The back arrow returns to the page as it was left: its place and zoom, the surroundings and the question of the
    search. Right-click gives Obsidian's file menu with "Show surroundings" added.
  - With a finger, a tap shows a card with "Open" and "Surroundings", and a long press opens the menu.
  - "Surroundings" shows only the notes within one, two or three steps of a note, with switches for incoming and
    outgoing links. A chip names the note, and the chip or Escape ends it.
  - The options panel at the top right is closed by default. It has filters (words, `path:`, `file:`, `tag:`, quotes and
    `-` for not), colours, lines, display, surroundings and "Restore defaults". The options are kept in the plugin's
    part of `data.json`, so sync carries them. Whether the panel is open stays per device.

## Use

- The icon with a fork in the left ribbon opens the graph, in the mode used last. The commands "Open graph", "Open
  graph of links", "Open graph of topics" and "Open local graph" are in the command palette, as are "Open related
  notes" and "Search by meaning". "Open graph" is on Cmd+G when the core plugin is off. When the core plugin "Graph
  view" is switched on, Cmd+G is its own; the plugin follows the switch while Obsidian runs, with no restart.
- Click a note to open it, hold Cmd or Ctrl to open it in a new tab, and right-click it for more. On the map, a tap
  shows a card with a button to open the note.
- The pin keeps the panel on one note while you open others.
- Keys on the map: arrows move it, `+` and `-` zoom, `0` shows everything, Escape ends a search, a surroundings view or a choice.

| Setting | Meaning |
|---|---|
| Number of related notes | 5 to 50 |
| Show at the bottom of notes | the list below the text, as well as in the panel |
| Folders to leave out | never suggested, for example templates |
| Folders to leave off the map | suggested, but not on the map, for example a large archive |
| This computer keeps the index up to date | for this device only: switch it off on every computer but one |
| Work out changed notes on this device | for this device only, where the index is read and not kept |
| Search by meaning for agents | the two tools for AI agents |

## What it stores

Notes are only read, never changed. The index holds paths, names of folders and groups, and numbers. It holds no text
of your notes. Still, treat it like the notes themselves: titles are readable in it, and the numbers allow guesses
about the content.

A device that reads the index keeps the same kind of data for the notes that changed there, in the database that Obsidian
has on that device. It is not in the vault, and sync does not carry it.

## Limits

- The model knows English. Notes in other languages are found by their exact words, and hardly by meaning.
- Only Markdown notes are read, no PDF files and no canvases. Of a very long note, the first 300 sections count, each
  with up to 1,000 characters.
- Two parts use things that Obsidian does not document: the place for the list at the bottom in reading mode, and the
  connection to "Local Vault MCP". If one of them changes, that part stays away and the rest keeps working.

## Development

```sh
npm install
npm test           # without Obsidian
npm run lint
npm run build      # main.js
npm run kernel     # after a change of native/kernel.c, needs zig
```

Two TypeScript versions are installed on purpose: version 7 does the type check (`tsc`), version 6 serves ESLint, whose TypeScript parser cannot use 7 yet. The `overrides` in `package.json` let the lint plugins run on ESLint 10 and keep an old `minimatch` with security notices out; drop them when `eslint-plugin-obsidianmd` no longer needs them.

The design is described in `docs/superpowers/specs/`. The code is under the MIT licence, the model under the Apache
License 2.0 (see `model/`).
