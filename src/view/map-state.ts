// What the Topics page keeps in the layout of Obsidian, so that the page comes back as it was left when its tab goes
// back to it: where the map is, the note of the surroundings and the question of the search. Read with care: a layout
// from another version, or a damaged one, may hold anything.
import type { View } from "./camera";

export type PageState = {
  camera?: View;
  surround?: string;
  question?: string;
};

// The parts of the state that are usable; the rest is left out.
export function pageStateOf(state: unknown): PageState {
  const saved = (state && typeof state === "object" ? state : {}) as Record<string, unknown>;
  const view = saved.camera as Partial<Record<keyof View, unknown>> | undefined;
  const camera =
    view && typeof view.x === "number" && typeof view.y === "number" && typeof view.scale === "number" && Number.isFinite(view.x) && Number.isFinite(view.y) && view.scale > 0
      ? { x: view.x, y: view.y, scale: view.scale }
      : undefined;
  return {
    camera,
    surround: typeof saved.surround === "string" && saved.surround !== "" ? saved.surround : undefined,
    question: typeof saved.question === "string" && saved.question !== "" ? saved.question : undefined,
  };
}
