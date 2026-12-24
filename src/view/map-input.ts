// Mouse, finger and keyboard on the canvas of the Topics page. Only the gestures are here: what they do is the map's.
export interface Gestures {
  hit(x: number, y: number, reach: number): number; // the note whose dot is near the point, -1 for none
  move(node: number, event: PointerEvent): void; // the mouse moves without a button: node under it, -1 for none
  leave(): void; // the mouse leaves the canvas
  press(): void; // a pointer goes down: nothing is previewed while it is down
  tap(node: number, event: PointerEvent): void; // a short press ended on a note, or on nothing (-1)
  menu(node: number, at: { x: number; y: number }, event?: MouseEvent): void; // right click, or a long press of a finger
  drag(dx: number, dy: number): void; // one pointer moved: pan
  pinch(x: number, y: number, dx: number, dy: number, factor: number): void; // two fingers: pan and zoom
  zoom(x: number, y: number, factor: number): void; // the wheel
  key(event: KeyboardEvent): boolean; // true when the key was used
}

const MOUSE_REACH = 14;
const FINGER_REACH = 28;
const STILL = 6; // pixels: less movement than this is a click
const MOVED = 10; // pixels: a finger that moves this far is not holding still
const LONG_PRESS_MS = 500;

export function attachGestures(canvas: HTMLCanvasElement, g: Gestures): void {
  const fingers = new Map<number, { x: number; y: number }>();
  let travelled = 0;
  let timer: number | undefined;
  let longPressed = false;
  let pressed = { x: 0, y: 0, node: -1 };
  const place = (event: MouseEvent): { x: number; y: number } => {
    const area = canvas.getBoundingClientRect();
    return { x: event.clientX - area.left, y: event.clientY - area.top };
  };
  const cancelLongPress = (): void => {
    canvas.win.clearTimeout(timer);
    timer = undefined;
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button > 1) return; // the right button opens the menu on contextmenu
    canvas.setPointerCapture(event.pointerId);
    if (fingers.size === 0) {
      travelled = 0;
      longPressed = false;
    }
    const at = place(event);
    fingers.set(event.pointerId, at);
    g.press();
    if (fingers.size === 1 && event.pointerType !== "mouse") {
      pressed = { ...at, node: g.hit(at.x, at.y, FINGER_REACH) };
      timer = canvas.win.setTimeout(() => {
        timer = undefined;
        if (fingers.size !== 1 || travelled >= MOVED) return;
        longPressed = true;
        if (pressed.node >= 0) g.menu(pressed.node, pressed);
      }, LONG_PRESS_MS);
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    const now = place(event);
    const before = fingers.get(event.pointerId);
    if (!before) {
      if (event.pointerType === "mouse") g.move(g.hit(now.x, now.y, MOUSE_REACH), event);
      return;
    }
    const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
    fingers.set(event.pointerId, now);
    const [dx, dy] = [now.x - before.x, now.y - before.y];
    travelled += Math.hypot(dx, dy);
    if (travelled >= MOVED) cancelLongPress();
    if (travelled < STILL) return;
    if (other) {
      travelled += STILL; // two fingers never make a tap
      const [old, wide] = [before, now].map((p) => Math.hypot(p.x - other.x, p.y - other.y)) as [number, number];
      g.pinch((now.x + other.x) / 2, (now.y + other.y) / 2, dx / 2, dy / 2, old > 0 ? wide / old : 1);
    } else g.drag(dx, dy);
  });

  const lift = (event: PointerEvent): void => {
    if (!fingers.delete(event.pointerId)) return;
    cancelLongPress();
    if (event.type === "pointercancel" || fingers.size > 0 || travelled >= STILL || longPressed) return;
    const at = place(event);
    g.tap(g.hit(at.x, at.y, event.pointerType === "mouse" ? MOUSE_REACH : FINGER_REACH), event);
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  canvas.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !fingers.has(event.pointerId)) g.leave();
  });

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const at = place(event);
    const node = g.hit(at.x, at.y, MOUSE_REACH);
    if (node >= 0) g.menu(node, { x: event.clientX, y: event.clientY }, event);
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      const at = place(event);
      g.zoom(at.x, at.y, Math.exp(-pixels * (event.ctrlKey ? 0.01 : 0.002)));
    },
    { passive: false },
  );

  canvas.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (g.key(event)) event.preventDefault();
  });
}
