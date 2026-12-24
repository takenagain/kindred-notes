# Kindred Notes: plan

**Spec:** `docs/superpowers/specs/2026-12-24-kindred-notes-design.md`

**Constraints:** no network code, no runtime dependency, notes are never written, British spelling, `innerHTML` is
forbidden, every module is tested first with vitest, no real note text in fixtures.

- [x] 1. Engine: `tools/model/build_model.py`, `native/kernel.c`, `src/engine/{model-file,tokenizer,encoder}.ts`.
      Test: token numbers equal, similarity to the original at least 0.995.
- [x] 2. Text: `src/text/{prepare,words}.ts`.
- [x] 3. Index in memory and on disk: `src/index/{format,store,note-index,fresh-note}.ts`.
- [x] 4. Worker and pool: `src/engine/{worker,engine}.ts`.
- [x] 5. Indexer: `src/index/indexer.ts` (scan, follow changes, save).
- [x] 6. Map: `src/map/{neighbours,groups,layout,names,colours,build,map-maker}.ts`.
- [x] 7. Views: `src/view/{panel,small-graph,note-list,map-view,map-picture,bottom}.ts`, `styles.css`.
- [x] 8. Agents: `src/mcp/{agent-tools,finder}.ts`.
- [x] 9. Plugin and settings: `src/{core,main,settings}.ts`.
- [x] 10. Graphics chip: `src/engine/{gpu,shaders}.ts`, choice in `src/engine/engine.ts`.
- [x] 11. Test in Obsidian on a copy of the vault, then on the iPad rig.
- [x] 12. Review by a fresh pair of eyes. Install.

Decided after the review: settings are one file for all devices, so when two devices change a setting before they
sync, the later one wins. The limit of 300 sections per note stays, because it bounds the memory on a tablet.

**Look hard at:** a half-synced index, a note edited while it is being computed, two computers that both write, a
vault with ten notes, a note without text, very long notes, a change of the MCP plugin.
