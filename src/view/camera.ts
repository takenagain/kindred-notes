// Which part of the map is on the screen.

export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// Pixels at the edges of the screen that lie under something else.
export interface Covered {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface View {
  x: number; // of the centre, on the map
  y: number;
  scale: number;
}

const FARTHEST = 0.5; // half the size at which everything fits
const NEAREST = 60;
const MARGIN = 0.92;
const FREE: Covered = { left: 0, right: 0, top: 0, bottom: 0 };

export class Camera {
  width = 1;
  height = 1;
  private area: Area = { left: 0, top: 0, right: 1, bottom: 1 };
  private centre = { x: 0.5, y: 0.5 };
  private scale = 1; // screen pixels per unit of the map
  private whole = 1; // the scale at which everything fits

  get view(): View {
    return { ...this.centre, scale: this.scale };
  }

  set view({ x, y, scale }: View) {
    this.centre = { x, y };
    this.scale = scale;
  }

  visible(): Area {
    const { x: left, y: top } = this.toWorld(0, 0);
    const { x: right, y: bottom } = this.toWorld(this.width, this.height);
    return { left, top, right, bottom };
  }

  // 1: everything fits exactly. 2: twice as large.
  get zoom(): number {
    return this.scale / this.whole;
  }

  resize(width: number, height: number): void {
    const zoom = this.zoom;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.whole = this.scaleFor(this.area, FREE);
    this.scale = this.whole * zoom;
  }

  // Shows an area. The first call sets the limits of the map.
  fit(area: Area, covered = FREE): void {
    this.area = area;
    this.whole = this.scaleFor(area, FREE);
    this.show(area, covered);
  }

  show(area: Area, covered = FREE): void {
    this.scale = Math.min(this.scaleFor(area, covered), this.whole * NEAREST);
    this.centre = {
      x: (area.left + area.right) / 2 - (covered.left - covered.right) / 2 / this.scale,
      y: (area.top + area.bottom) / 2 - (covered.top - covered.bottom) / 2 / this.scale,
    };
  }

  toScreen(x: number, y: number): { x: number; y: number } {
    return { x: (x - this.centre.x) * this.scale + this.width / 2, y: (y - this.centre.y) * this.scale + this.height / 2 };
  }

  toWorld(x: number, y: number): { x: number; y: number } {
    return { x: (x - this.width / 2) / this.scale + this.centre.x, y: (y - this.height / 2) / this.scale + this.centre.y };
  }

  pan(dx: number, dy: number): void {
    this.moveTo(this.centre.x - dx / this.scale, this.centre.y - dy / this.scale);
  }

  zoomAt(x: number, y: number, factor: number): void {
    const before = this.toWorld(x, y);
    this.scale = Math.max(this.whole * FARTHEST, Math.min(this.whole * NEAREST, this.scale * factor));
    const after = this.toWorld(x, y);
    this.moveTo(this.centre.x + before.x - after.x, this.centre.y + before.y - after.y);
  }

  private moveTo(x: number, y: number): void {
    const { left, right, top, bottom } = this.area;
    this.centre = { x: Math.max(left, Math.min(right, x)), y: Math.max(top, Math.min(bottom, y)) };
  }

  private scaleFor(area: Area, covered: Covered): number {
    const [w, h] = [Math.max(1e-9, area.right - area.left), Math.max(1e-9, area.bottom - area.top)];
    return Math.min(Math.max(1, this.width - covered.left - covered.right) / w, Math.max(1, this.height - covered.top - covered.bottom) / h) * MARGIN;
  }
}

// The view on the way from one to another. The size changes evenly, and so does the place on the screen.
export function between(from: View, to: View, share: number): View {
  const scale = from.scale * (to.scale / from.scale) ** share;
  const way = Math.abs(to.scale / from.scale - 1) < 1e-3 ? share : (1 - from.scale / scale) / (1 - from.scale / to.scale);
  return { x: from.x + (to.x - from.x) * way, y: from.y + (to.y - from.y) * way, scale };
}
