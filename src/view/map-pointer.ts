// The mouse, the finger and the wheel on the Topics page: what a press, a move, a tap, a drag, a pinch and a turn of the
// wheel do. The note under the pointer is found here; the card and the preview are in map-touch.
import { Platform } from "obsidian";
import type { Camera } from "./camera";
import { isDrawn } from "./drawn";
import type { Gestures } from "./map-input";
import type { Scene } from "./map-picture";
import { dotRadius } from "./map-scale";
import type { MapTouch } from "./map-touch";

const AFTER_WHEEL_MS = 400; // no preview while the wheel turns

// What the gestures need from the page.
export interface PointerPage {
  readonly camera: Camera;
  readonly canvas: HTMLCanvasElement;
  readonly touch: MapTouch;
  scene(): Scene | undefined;
  hoverPath(): string;
  setHover(path: string): void;
  open(path: string, event: MouseEvent): void;
  stopGlide(): void;
  redraw(): void;
}

// The note whose dot is nearest the point, among the dots on the screen, within reach (or its own size). -1 for none.
export function dotAt(scene: Scene, camera: Camera, x: number, y: number, reach: number): number {
  const { graph, view } = scene;
  let best = -1;
  let distance = reach;
  for (const node of view.dots) {
    if (!isDrawn(view, scene.focus, node)) continue;
    if (scene.lit && !scene.lit[node]) continue;
    const p = camera.toScreen(view.x[node]!, view.y[node]!);
    const d = Math.hypot(p.x - x, p.y - y);
    const size = dotRadius(camera.zoom, graph.size[node]!, scene.options.dots) + (Platform.isMobile ? 8 : 3);
    if (d < Math.max(reach, size) && d < distance) {
      best = node;
      distance = d;
    }
  }
  return best;
}

export function pointerGestures(page: PointerPage): Gestures {
  const { camera, touch } = page;
  let wheelAt = 0;
  const pathOf = (node: number): string => page.scene()!.graph.path[node]!;
  return {
    hit: (x, y, reach) => {
      const scene = page.scene();
      return scene ? dotAt(scene, camera, x, y, reach) : -1;
    },
    move: (node, event) => {
      page.canvas.toggleClass("is-pointing", node >= 0);
      if (Date.now() - wheelAt < AFTER_WHEEL_MS) return;
      const path = node >= 0 ? pathOf(node) : "";
      if (path === page.hoverPath()) return;
      page.setHover(path);
      if (node >= 0) touch.hover(event, path, page.canvas);
      else touch.hidePreview();
    },
    leave: () => {
      page.setHover("");
      touch.hidePreview();
    },
    press: () => {
      page.stopGlide();
      touch.hidePreview();
    },
    tap: (node, event) => {
      if (node < 0) {
        // A tap on nothing: the card and the highlight of the tapped note go.
        if (event.pointerType !== "mouse") {
          page.setHover("");
          touch.hideCard();
        }
        return;
      }
      const path = pathOf(node);
      if (event.pointerType === "mouse") page.open(path, event);
      else {
        page.setHover(path);
        touch.showCard(page.scene()!.graph, node);
      }
    },
    menu: (node, at, event) => {
      const path = page.scene()?.graph.path[node];
      if (path) touch.menu(path, at, event);
    },
    drag: (dx, dy) => {
      camera.pan(dx, dy);
      page.redraw();
    },
    pinch: (x, y, dx, dy, factor) => {
      camera.pan(dx, dy);
      camera.zoomAt(x, y, factor);
      page.redraw();
    },
    zoom: (x, y, factor) => {
      wheelAt = Date.now();
      page.stopGlide();
      touch.hidePreview();
      camera.zoomAt(x, y, factor);
      page.redraw();
    },
  };
}

// Whether a key is the page's: the page is the active one, no shortcut with Cmd, Ctrl or Alt, and the key is not typed
// into a field. After a click on "Surroundings" the focus is on the page itself, so the page takes the keys.
export function keyIsPages(event: KeyboardEvent, root: HTMLElement, active: boolean): boolean {
  if (!active || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.matches("input, textarea, select, [contenteditable]")) return false;
  return target === target.ownerDocument.body || root.contains(target);
}

export interface KeyPage {
  readonly camera: Camera;
  surrounded(): boolean; // the surroundings of a note are shown
  endSurroundings(): void;
  clearChoice(): void;
  whole(): void; // glide to the whole map
  redraw(): void;
}

// Arrow keys pan, plus and minus zoom, 0 shows everything, Escape ends the surroundings or the choice. True when used.
export function pageKey(page: KeyPage, event: KeyboardEvent): boolean {
  const { camera } = page;
  const [w, h] = [camera.width, camera.height];
  const pan: Record<string, [number, number]> = { ArrowLeft: [w / 6, 0], ArrowRight: [-w / 6, 0], ArrowUp: [0, h / 6], ArrowDown: [0, -h / 6] };
  const step = pan[event.key];
  if (step) camera.pan(...step);
  else if (event.key === "+" || event.key === "=") camera.zoomAt(w / 2, h / 2, 1.4);
  else if (event.key === "-") camera.zoomAt(w / 2, h / 2, 1 / 1.4);
  else if (event.key === "0") page.whole();
  else if (event.key === "Escape") {
    if (page.surrounded()) page.endSurroundings();
    else page.clearChoice();
  } else return false;
  page.redraw();
  return true;
}

// A key of the page, when the page is the active one and no field has the key. Nothing else sees the key then.
export function pageKeyDown(event: KeyboardEvent, root: HTMLElement, active: boolean, page: KeyPage): void {
  if (!keyIsPages(event, root, active)) return;
  if (pageKey(page, event)) event.preventDefault();
}
