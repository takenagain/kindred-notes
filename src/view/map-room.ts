// The room that the controls cover on the Topics page, in pixels from the edges of the page. The first view fits the map
// into what is left, so that a name at the edge of the map is not under a control.
import type { Covered } from "./camera";
import type { Controls } from "./map-controls";

// Free room at every edge of the first view: a name is drawn beside its dots, so one at the edge of the bulk would
// otherwise lie under a control or be cut off by the edge of the page.
const FIT_PAD = 24;

// What the controls cover: the legend at the left when it is open, the groups button and the icons at the top, and the
// bar at the bottom. Read from the screen, so it is right for any layout.
export function roomOf(page: HTMLElement, controls: Controls, legendShown: boolean, win: Window): Covered {
  const view = page.getBoundingClientRect();
  return {
    left: legendShown ? controls.legend.getBoundingClientRect().right - view.left : 0,
    right: 0,
    // The search and the icons are at the top right: the band at the top covers them as well as the groups button.
    top: Math.max(controls.groupsButton.getBoundingClientRect().bottom, controls.optionsButton.getBoundingClientRect().bottom) - view.top,
    bottom: parseFloat(win.getComputedStyle(controls.left).marginBottom) || 0,
  };
}

// The room of the first view: what the controls cover, and the free room at every edge.
export function firstRoom(room: Covered): Covered {
  return { left: room.left + FIT_PAD, right: FIT_PAD, top: room.top + FIT_PAD, bottom: room.bottom + FIT_PAD };
}
