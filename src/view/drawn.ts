// Which dots are drawn and which groups have one on the screen. Pure: no canvas, no Obsidian.

// Groups with at least one shown note, by place in the list of groups. A note on the map has a group and a part of it;
// both are marked. A name is written only for a marked group: a name over empty space would stay when a filter hides
// all the notes of its group.
export function groupsWithDots(notes: { group: number; subgroup: number }[], dots: ArrayLike<number>, onMap: ArrayLike<number>, groupCount: number): Uint8Array {
  const marked = new Uint8Array(groupCount);
  for (let i = 0; i < dots.length; i++) {
    const node = dots[i]!;
    if (!onMap[node]) continue; // a folder, theme or empty note is not on the map, so it has no group
    const note = notes[node]!;
    if (note.group >= 0) marked[note.group] = 1;
    if (note.subgroup >= 0) marked[note.subgroup] = 1;
  }
  return marked;
}

// A note is drawn when its dot is shown and, around one note, when it is one of those notes. A ring is drawn only for
// a drawn note: the open note can be hidden by the filter.
export function isDrawn(view: { shown: ArrayLike<number> }, focus: ArrayLike<number> | undefined, node: number): boolean {
  return view.shown[node] === 1 && (focus === undefined || focus[node] === 1);
}
