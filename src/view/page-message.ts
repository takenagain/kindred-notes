// The line over the map: why nothing is drawn. Pure, so the wording is checked by the tests.

export interface MessageState {
  work: string; // what is being done now, "" for nothing
  hasMap: boolean; // the map and the table of links are there
  shown: number; // dots on the screen
  missing: string; // why there is no map yet
}

export function pageMessage(state: MessageState): string {
  if (state.work) return state.work;
  // Only when the map is really missing is the old reason given; with a map, nothing shown means the filter hides it all.
  if (!state.hasMap) return state.missing;
  if (state.shown === 0) return "No notes match. Change the filter or the options.";
  return "";
}
