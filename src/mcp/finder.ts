// The two questions that agents can ask, answered by the core.
import type { Core } from "../core";
import type { Hit } from "../index/note-index";
import { noteTitle } from "../text/prepare";
import { shorten } from "../view/arrange";
import type { Finder, Found } from "./agent-tools";

const LONGEST_EXCERPT = 500;

export function finderFor(core: Core): Finder {
  const describe = (hits: Hit[]): Promise<Found[]> =>
    Promise.all(
      hits.map(async (hit) => {
        const passage = await core.passage(hit);
        return {
          path: hit.path,
          title: noteTitle(hit.path),
          score: Math.round(hit.score * 100) / 100,
          heading: passage?.heading ?? "",
          line: (passage?.line ?? 0) + 1,
          excerpt: shorten(passage?.text ?? "", LONGEST_EXCERPT),
        };
      }),
    );
  return {
    search: async (query, limit, accept) => describe(await core.search(query, limit, accept)),
    related: async (path, limit, accept) => {
      await core.load();
      const entry = core.index.get(path);
      return entry ? describe(core.index.relatedTo(entry, limit, accept)) : [];
    },
  };
}
