# Graph page: design

Date: 24 December 2026. Status: approved by the request, decisions below are mine.

## What was asked

1. A full "Graph" page like the one in Obsidian: click notes, hover to preview them, clusters, view options, and a
   directed graph based on links and on meaning. A table of relationships in the index, computed on the Mac, so that
   the iPad only draws.
2. The same page as Obsidian's own graph (links and tags), inside this plugin, so that the core plugin "Graph view"
   can be switched off for good.

## Decision: one page with two modes

A switch at the top left of the page: **Links** | **Topics**.

- **Links** is Obsidian's own graph page, not a copy. Obsidian creates the core plugin's views even when that plugin is
  off: `app.internalPlugins.getPluginById("graph").views.graph(leaf)`. Checked on 1.16.2 with the core plugin off:
  1,210 dots, 3,988 lines after 1.2 seconds, with the filters and colour groups of `graph.json`. So filters, groups,
  display, forces, time-lapse, dragging, tags, attachments and the local graph are exactly the same, and stay so when
  Obsidian changes them. No code of Obsidian is copied.
- **Topics** is the present map of notes, extended: links with arrows, similar notes as lines, view options, hover
  preview, surroundings of a note.

Rejected: writing our own copy of the link graph (large, never quite the same), a third layout from links only (931
loose groups in a measurement, and the Links mode shows it better), WebGL (canvas 2D draws 3,400 dots and 30,000 lines
in 7 ms per frame in the iPad's engine on a Mac).

## Links mode

- Own view types `kindred-links` and `kindred-local-links`. The creator calls Obsidian's creator and replaces
  `getViewType` of that one object. So nothing clashes when the core plugin is on, and both can be open.
- The options live in `graph.json`, as before. The core plugin reads them only when it is switched on. When
  `instance.options` is not set, the plugin reads them with `await graph.loadData()` before the first view is made, and
  again when the page is opened and the core plugin is off, because sync may have brought a newer file.
- If a future Obsidian has no `views.graph`, the page shows: "This version of Obsidian does not offer its graph to
  other plugins. You can switch on the core plugin Graph view." The Topics mode is not affected. Everything that touches
  these internals is in one file, `src/view/core-graph.ts`, and never throws.
- Hover: with the core plugin off, the plugin registers the hover source `graph`, the same as the core plugin does: a
  preview needs Cmd or Ctrl. Settings → Page preview has a switch for it. (In 0.2.0 no key was needed.)

## Topics mode

What is on the page:

| Thing | Default | Options |
|---|---|---|
| Notes of the map, coloured by topic | on | colour by topic, by smaller topic, by folder (the eight largest, the others grey) |
| Links between them, with an arrow from the note that has the link to the other note; both ways: a head at both ends | on | links on/off, arrows on/off |
| Similar notes, as thin lines without a head | on | on/off, "at least … % similar" |
| Notes without any line | on | on/off |
| Folder, theme and empty notes, as hollow dots in the middle of the notes they link. A folder or theme note is not on the map but has links. An empty note (no text of its own) is found on the map by its title, but it is not a note of the map: it is a hollow dot only when two or more notes of the map link with it (either way) | off | on/off |
| Filter | empty | words, `path:`, `file:`, `tag:`, quotes, `-` for not: the subset of Obsidian's search that needs no text of the notes |
| Search by meaning, top right: a question and Enter light the notes that answer it, with their count; Escape clears it. Also in the side panel, with or without an open note | empty | the question |
| Titles, dot size, line width | middle | three sliders |

- A dot is larger when more links go in and out, like in Obsidian, but at most twice as large.
- The first view leaves room for the controls: the Groups button and the search and icons at the top, the legend at the left
  when it is open, and 24 px at every edge, so that a name at the edge of the map is not under a control or cut off.
- Two Topics pages show the same options: a change in one is made in the others too.
- Pointing at a note: its lines and their other ends stay, everything else steps back. Links that go out, links that
  come in and similar notes have different looks (colour and dash), explained by a small legend in the options. The
  neighbours show their titles, at most 12. With Cmd or Ctrl held, Obsidian shows the preview of the page.
- Click: opens the note in the same tab, as Obsidian's own graph does (Cmd or middle button: in a new tab). The back arrow
  returns to the page as it was left: its place and zoom, the surroundings and the question of the search. Right click:
  Obsidian's file menu plus "Show surroundings".
- Finger: a tap selects the note and shows the card with "Open" and "Surroundings"; a long press opens the menu.
- Surroundings (what Obsidian calls the local graph, here for links and meaning): only the notes within 1, 2 or 3 steps
  over the visible kinds of lines, with switches for incoming and outgoing links. A chip names the note and ends it;
  so does Escape. The camera goes there.
- The options are a panel at the top right like Obsidian's, closed by default, with "Restore defaults". They are kept in
  `data.json` under `graph` (written half a second after the last change) and so travel with the vault.
- Search by meaning, the list of groups, "Go to the open note" and "Show everything" stay.

## Opening it

One icon in the left bar ("Open graph", `git-fork`) instead of "Open map of notes". It opens the mode used last on this
device, Links the first time. Commands: "Open graph" (Cmd+G when the core plugin is off; the command is added again when
the core plugin is switched, with `Plugin.removeCommand`, which exists since app 1.7.2), "Open graph of links", "Open
graph of topics" (id `open-map` stays), "Open local graph", "Start graph time-lapse animation". The menu "Open linked
view" of a note gets "Open local graph" when the core plugin is off.

## The table of relationships

New file `index/edges.bin`, written only by the computer that keeps the index, only when its bytes would differ:

```
"KNED"  u32 format = 2  u32 checksum (hash32 of everything after these 12 bytes; a damaged file is refused)
u32 number of notes with links     per note, sorted by hash:  u32 hash32(path), u16 n, n × (u32 hash32(target), u8 count up to 255)
u32 number of notes with similars  per note, sorted by hash:  u32 hash32(path), u8 n, n × (u32 hash32(other), u8 score × 255)
```

- Links: every link between two Markdown files of the vault as Obsidian resolved it (`allLinks`, from
  `metadataCache.resolvedLinks`), without links to itself, including folder and theme notes. About 24,000 links, 140 kB.
- Similar: the 12 nearest notes of every note on the map, with the same score as in the panel. About 90 kB. They are
  compared all with all only when the map is made, or when there is no usable table (none, damaged, or of another
  format). Between two maps the pairs are kept: a renamed note takes its new name in them with the same score, a deleted
  note's pairs go. Scores of edited notes do not move until the next map, which keeps the file the same when only text
  changed.
- Written after every task that changes the links or the map. Saving a note that changes no link writes nothing and
  makes no comparison; a new link writes once, with the similar part unchanged.
- A note that is renamed while Obsidian is closed gets its similar lines back with the next map (its links are right at once).
- Paths are not stored, only their hash; the reader finds the paths among the files of the vault. Two paths with the same
  hash (chance 0.1 % for this vault) are both left out.
- Obsidian must have finished resolving links first, otherwise an incomplete table would be written. The wait lasts at
  most 60 seconds (`links-ready.ts`); then the task fails, says why, and is tried again later.
- The page reads the table with the notes that are on the map, so a note in a folder left out or left off the map is no
  dot and no line. The table keeps those links and those similar pairs anyway, so that a change of the settings needs
  no write, and a folder that is taken back in shows its similar notes at once, without a similar pass.
- The iPad reads it like the other files. Without the file, the page has no lines and works.

## The layout

Links now take part in it: every linked pair adds 1 to the weight that the meaning gives (0 to 1). Measured on this
vault: neighbours by meaning stay neighbours (52.0 % against 53.6 %), half as long lines (median 1.6 % of the width
against 3.6 %), a third as many very long ones (3.7 % against 10.1 %). Groups are found with the same weights. `MAP_FORMAT`
becomes 2, so the map is made once again after the update.

## Files

| File | Change |
|---|---|
| `src/index/edges.ts` | new: encode, decode, checksum, similar pairs, renames |
| `src/links-ready.ts` | new: the wait for Obsidian's links, with its limit; testable without Obsidian |
| `src/index/store.ts` | reads and writes `edges.bin` |
| `src/map/build.ts`, `groups.ts`, `map-maker.ts`, `types.ts` | linked pairs in weights and layout, similar notes for the table |
| `src/engine/*` | a job "near": nearest notes with scores |
| `src/core.ts` | `edges()`, when to write; `Host.allLinks` gives every link with its count (the table), `Host.linksFrom` the targets of a note that is only a list, `Host.linksReady()` waits (see `links-ready.ts`) |
| `src/view/core-graph.ts` | new: everything about Obsidian's internals, including the internal events, which are optional |
| `src/view/links-view.ts` | new: creators of the two link views, the message when not available |
| `src/view/mode-switch.ts` | new: Links / Topics |
| `src/view/graph-filter.ts` | new, without Obsidian: the filter language |
| `src/view/graph-model.ts` | new, without Obsidian: which dots and lines are visible, neighbours, surroundings, sizes |
| `src/view/graph-options.ts` | new: the panel |
| `src/view/map-view.ts`, `map-picture.ts` | lines, arrows, highlight, menu, preview; split when a file grows past 400 lines |
| `src/settings-data.ts` | `graph: GraphOptions` with checks for values from outside |

## Memory of the Links mode

Obsidian's code draws every dot, line, arrow and title as an object of PixiJS with its own shape or its own picture.
In the iPad's engine with 3,300 notes that is close to 500 MB, about 180 MB of it is never given back after the page
is closed, and moving over all titles brings the app to 1.4 GB, near the point where iPadOS ends it.
`src/view/lean-graph.ts` changes what Obsidian's code gets when it asks PixiJS for a part, on the renderer of our own
page only:

- One shared picture for all dots and one for all arrows. The cause of the memory that stayed was a shape per dot with
  buffers of its own.
- A line is one object instead of two; there are no arrows while arrows are off.
- A title has a picture only while it is in view, and a number of them are kept for the way back (100 on tablets and
  phones, 400 on a computer).
- On tablets and phones the page has no smoothing by the graphics chip, which would take about 140 MB. The picture of
  a line has soft edges instead. The ring around the note under the finger is drawn by Obsidian itself and has hard
  edges there. A title has half the pixels per side while it is shown at less than three quarters of its size, which is
  only the case when the slider for the titles shows them from far away: 1,900 titles in view then take 330 MB less, and
  each still has at least one pixel for each pixel of the screen.
- On close, the pictures and the canvas are given back.

If a part is asked for something it does not know, because Obsidian changed, the light parts are taken away and
Obsidian draws with its own. Measured in the iPad's engine (web process after garbage collection): opening adds 117 MB
instead of 460 to 500; after moving over all titles 595 instead of 1,421 in total; after closing twice 454 instead of
804; a frame takes 7 ms instead of 17 with the whole graph in view. With 10,000 notes and 40,000 links the highest
value is 662 MB instead of 2,461.

Rejected: ending Obsidian's drawing and writing an own one (never quite the same), fewer dots or titles (visible), a
limit on the pixels of the page (blurred on a tablet).

## Checks

- Unit tests first for every module without Obsidian. 10,000 random tables survive encode and decode; damaged files are
  refused, also a flipped byte anywhere in the body; the same edges in another order give the same bytes. Core tests
  count the all-pairs passes and the writes: a restart writes nothing, an edit without link changes writes nothing and
  computes nothing, a new link writes once, a rename keeps the scores, a new map computes the pairs again.
- The desktop rig with a copy of the vault: start, index ready, `edges.bin` written once; a second start writes nothing;
  a line without links appended writes nothing; a link appended writes once. Sizes and times are in the report of the
  change.
- Desktop rig with a copy of the vault: both modes, all options, core plugin on, off, and switched while pages are open,
  restart with open pages, light and dark theme, second window.
- iPad engine rig: both modes on tablet and phone size, tap, long press, pinch, panel with the keyboard open, no writes.
- Speed: a frame of the Topics mode with everything on stays below 12 ms on this Mac in the iPad engine; opening it below
  half a second once the index is loaded.

## Not part of this

Moving dots by hand in the Topics mode, time-lapse there, copies as a picture, links to files that do not exist (the Links
mode has all of them), a new tool for agents.
