# Kindred Notes: design

24 December 2026

## Intent

An Obsidian plugin that shows notes related to the open one, in a side panel with a small graph and a list, or as a
list at the bottom of the note. It also draws a map of all notes, grouped by meaning instead of by tags and labels,
and lets AI agents search the vault by meaning through the MCP plugin that is already installed.

It replaces Smart Connections for this use. It is written from scratch: no code of that plugin was read or copied.

**Goals**

- Everything works offline. The plugin contains no network code, no account and no links to paid versions.
- The iPad is a full reader. A computer does the heavy work and the result travels with the vault's normal sync.
- Results at least as good as Smart Connections with its standard model.
- Small: one panel, one map, one optional list, two agent tools, one settings page.

**Not goals:** chat, random notes, a choice of models, PDF or canvas content, indexing on the iPad.

## Approaches

1. Fork Smart Connections. Its licence and size make it a poor base, and most of it is unwanted.
2. Own plugin with a machine learning library (transformers.js, ONNX Runtime). Quick to write, but 20 to 40 MB of
   library code, large memory peaks on the iPad, and files that have to be fetched from the network.
3. **Own plugin with an own small engine (chosen).** One model of 23 MB, a kernel of a few hundred lines of C compiled
   to WebAssembly (8 KB), no dependency. More work once, then little to maintain.

## Model and method

Chosen by test on 24 December 2026 with 240 search questions, and with 504 related-note suggestions rated blind.

| | Smart Connections as installed | this method |
|---|---|---|
| Search, right note first (words) | 70 % | 80 % |
| Search, three exact rare words, mean reciprocal rank | not measured | 0.95 |
| Related notes, first suggestion (0 to 3) | 2.33 | 2.52 |
| Related notes, first six | 2.05 | 2.16 |
| Clear mistakes among the first six | 1.7 % | 0.3 % |

- Model: `mdbr-leaf-ir` by MongoDB, Apache-2.0, 22.6 million weights, English. Weights are stored as 8-bit integers.
  The first 256 of its 768 output numbers are used and stored as 8-bit integers.
- Text: front matter, generated link blocks, comments, embeds and markup are removed. Of an address, only the words in
  it stay ("how to bake bread"). Lines that occur in 12 or more notes (journal prompts, newsletter footers) are removed
  too. The rest is split at headings and at 1,000 characters. Each section goes to the model with the note's title
  (unless the title is a date) and its headings.
- Vector of a note: mean of its sections, short sections count less, minus the mean of all notes, plus 0.4 times the
  meaning of its folder names.
- A note that is only a generated list of links has no meaning of its own. It is never suggested, and it shows what the
  notes in its list are related to.
- Search: similarity of the question to the best section of each note, plus 0.15 times a word score (BM25), so that
  exact names are found as well.

### Speed

A web worker runs the model with the kernel, up to four workers on a computer and one on other devices. When 64 or
more texts wait, one worker does them on the graphics chip through WebGPU (Metal on a Mac). At the start it compares
one text with the result of the processor and gives up the graphics chip if the two differ or anything fails. For a
single question the processor is faster.

Measured on an M2 Max with 3,320 notes in 23,325 sections: 397 seconds on the processor, 45 seconds on the graphics
chip, 59 seconds in Obsidian with the start and the map. The lists of related notes agree to 99.4 %, and the first
suggestion was the same for all 298 notes compared.

## Parts

| Part | Task |
|---|---|
| `text/` | note text to sections, words for the word score |
| `engine/` | tokenizer, kernel for the processor, shaders for the graphics chip, worker, pool of workers |
| `index/` | file format, storage, ranking in memory, indexer (computers only), the open note as it is right now |
| `map/` | neighbours, groups (Louvain), layout (as in UMAP), names of groups |
| `view/` | side panel, map, list at the bottom of a note |
| `mcp/` | two tools added to the "Local Vault MCP" plugin |
| `core.ts` | everything behind the views, without Obsidian |

### Index

Files in the plugin's folder, so they sync like the rest of the vault: 64 files with notes (a note belongs to the file
its path hashes to), one with shared data, one with the map. About 9 MB for 3,500 notes. A changed note rewrites one
file of about 140 KB.

Only a computer writes the index. The setting is per device: on for computers, not available on phones and tablets.
At each start the computer reads all notes, a few milliseconds at a time, and computes the sections that changed. After
that it follows changes, 30 seconds after the last edit of a note. Sections are recognised by a hash of their text, so
a moved note costs nothing.

The iPad reads the index when a view needs it. Then it looks every minute, and whenever the app comes to the front,
whether sync brought other files. When the open note is new or
changed there, the iPad computes that one note in memory and saves nothing.

A file that is damaged, half synced or of another version is ignored. The computer then computes those notes again.

### Side panel

Field for search by meaning, small graph (open note in the middle, nearer means more similar, colours are the groups
of the map), list with score, title and folder. A row opens to show the matching passage. A pin keeps the panel on one
note. Click opens, Cmd or Ctrl opens a new tab, hover with that key shows the page preview, rows can be dragged into a
note. A finger has no hover: the first tap in the graph shows the title, the second one opens the note.

The same list can stand at the bottom of notes, below Obsidian's backlinks. In reading mode Obsidian takes parts of a
long note off the page while they are out of sight. The list therefore goes into the renderer's own footer.

### Map

All notes as dots, similar notes near each other, groups with names. Zooming in shows the names of smaller groups and
then titles. A search lights up the notes it finds and brings them into view. So does choosing a group from the list.
A setting leaves folders out. With a finger, a tap shows a card with the title and a button to open the note.

The computer calculates the map again when more than one note in a hundred came or went, and starts from the old
positions so that the map stays familiar. Every device can draw it and puts new notes next to those they are related to.

Names: per group, the 20 words that are frequent in it and rare elsewhere are candidates. The model then compares each
of them, as if it were a search, with the notes of the group and with the notes around it. Up to three words that fit
best make the name. Words that mean the same count once. A narrow map shows the first word only.

Colours come from a palette of eight that was checked for colour-blind readers. Neighbouring groups get colours that
are easy to tell apart, and all colours are used about equally often. A group keeps its colour when the map is made
again. The name on the map identifies a group, not its colour alone.

### Agents

If the plugin "Local Vault MCP" runs, two read-only tools appear on its existing server: `semantic_search` and
`find_related_notes`. Every result passes that plugin's own access check, so its blacklist holds. The connection is
undone when either plugin is switched off. If that plugin changes and no longer fits, nothing is added and the
settings page says so.

## Safety

- Notes are only read, never changed.
- The index holds numbers, paths and folder names, no text of notes. It is as private as the vault, because a path is
  readable and vectors allow guesses about the content.
- Note text is shown as text, never as HTML.

## Tests

Unit tests for every part without Obsidian, including a comparison of tokenizer, kernel and shaders with the original
model. Then a copy of a real vault in a separate Obsidian, and Obsidian's code for the iPad in a web view of the kind
the iPad uses, in the size of a tablet and of a phone. In that web view on a Mac, the panel had its list 46 ms after it
was opened, the first search took 59 ms and later ones 17 ms. The web view used 275 MB before the plugin, 346 MB with
it and 500 MB at most, while the model was loaded.
