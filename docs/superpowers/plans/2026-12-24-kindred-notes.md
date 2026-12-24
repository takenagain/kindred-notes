# Kindred Notes: plan

**Spec:** `docs/superpowers/specs/2026-12-24-kindred-notes-design.md`

**Constraints:** no network code, no runtime dependency, notes are never written, British spelling, `innerHTML` is
forbidden, every module is tested first with vitest, no real note text in fixtures.

- [x] 1. Engine: `tools/model/build_model.py`, `native/kernel.c`, `src/engine/{model-file,tokenizer,encoder}.ts`.
      Test: token numbers equal, similarity to the original at least 0.995.
- [ ] 2. Text: `src/text/{prepare,words}.ts`.
- [ ] 3. Index in memory and on disk: `src/index/{format,store,notes}.ts`.
- [ ] 4. Worker and pool: `src/engine/{worker,client}.ts`.
- [ ] 5. Indexer: `src/index/indexer.ts` (scan, follow changes, save).
- [ ] 6. Map: `src/map/{neighbours,groups,layout,names,build}.ts`.
- [ ] 7. Views: `src/view/{panel,panel-graph,map-view,footer,open}.ts`, `styles.css`.
- [ ] 8. Agents: `src/mcp/bridge.ts`.
- [ ] 9. Plugin and settings: `src/{main,settings}.ts`.
- [ ] 10. Test in Obsidian on a copy of the vault, then on the iPad rig. Review by a fresh pair of eyes. Install.

**Look hard at:** a half-synced index, a note edited while it is being computed, two computers that both write, a
vault with ten notes, a note without text, very long notes, a change of the MCP plugin.
