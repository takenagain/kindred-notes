# Kindred Notes

An [Obsidian](https://obsidian.md) plugin that finds notes with a similar meaning. It works offline: there is no
account, no paid version and no network code in it.

- **Related notes** in a side panel: a small graph and a list with scores. A row opens to show the passage that fits
  best. The same list can also stand at the bottom of every note.
- **Search by meaning** in the same panel: ask a question, or type a few words. Exact names are found as well.
- **Map of all notes**: similar notes lie near each other and form groups with names, without any tags or labels.
- **Search for AI agents**: if the plugin "Local Vault MCP" runs, its server gets two more tools, `semantic_search`
  and `find_related_notes`. The access rules of that plugin apply to them.

## Computers compute, tablets and phones read

One computer keeps the index. It uses the graphics chip (WebGPU, which is Metal on a Mac) when there is a lot to do,
and otherwise the processor. The index is a set of small files in the plugin's folder, so the sync that carries your
vault also carries the index. Phones and tablets only read it. They compute the notes on the screen if they are new or
were edited there, and the words you search for.

With 3,300 notes, the first index takes about a minute on an M2 Max with its graphics chip, and about seven minutes
without it. After that, only what changes is computed, half a minute after the last edit of a note.

## Install

Copy these files into the folder `.obsidian/plugins/kindred-notes/` of your vault, then switch the plugin on in
Obsidian's settings:

- `main.js`, `manifest.json` and `styles.css` from `npm run build`
- `model/leaf-ir-256.bin`

Your sync has to include the folder `.obsidian/plugins/`. On the other devices, sync first and then switch the plugin
on there.

## Use

- The icon with the map in the left ribbon opens the map. The commands "Open related notes", "Open map of notes" and
  "Search by meaning" are in the command palette.
- Click a note to open it, hold Cmd or Ctrl to open it in a new tab, and right-click it for more. With a finger, a
  tap in the graph shows the title and a second tap opens the note. On the map, a tap shows a card with a button to open it.
- The pin keeps the panel on one note while you open others.
- Keys on the map: arrows move it, `+` and `-` zoom, `0` shows everything, Escape ends a search or a choice.

| Setting | Meaning |
|---|---|
| Number of related notes | 5 to 50 |
| Show at the bottom of notes | the list below the text, as well as in the panel |
| Folders to leave out | never suggested, for example templates |
| Folders to leave off the map | suggested, but not on the map, for example a large archive |
| This computer keeps the index up to date | for this device only: switch it off on every computer but one |
| Search by meaning for agents | the two tools for AI agents |

## What it stores

Notes are only read, never changed. The index holds paths, names of folders and groups, and numbers. It holds no text
of your notes. Still, treat it like the notes themselves: titles are readable in it, and the numbers allow guesses
about the content.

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

The design is described in `docs/superpowers/specs/`. The code is under the MIT licence, the model under the Apache
License 2.0 (see `model/`).
