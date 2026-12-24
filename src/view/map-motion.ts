// The camera of the Topics page moves in glides: a short slide to an area, eased at both ends, and one frame at a time.
// The page says what to paint; this file says when.
import { between, type Area, type Camera, type Covered } from "./camera";

const GLIDE_MS = 350;

type Glide = { from: { x: number; y: number; scale: number }; to: { x: number; y: number; scale: number }; start: number };

export class Motion {
  private glide: Glide | undefined;
  private frame = 0;

  constructor(
    private readonly win: Window,
    private readonly camera: Camera,
    private readonly room: () => Covered, // what the controls cover, for the area to fit
    private readonly paint: () => void,
    private readonly ready: () => boolean, // nothing is drawn before the first view is fitted
  ) {}

  // A press or the wheel stops a glide that is under way.
  stop(): void {
    this.glide = undefined;
  }

  cancel(): void {
    this.win.cancelAnimationFrame(this.frame);
  }

  glideTo(area: Area): void {
    const from = this.camera.view;
    this.camera.show(area, this.room());
    const still = this.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.glide = { from, to: this.camera.view, start: still ? -Infinity : 0 };
    this.camera.view = from;
    this.redraw();
  }

  redraw(): void {
    if (this.frame || !this.ready()) return;
    this.frame = this.win.requestAnimationFrame((time) => {
      this.frame = 0;
      if (this.glide) this.takeStep(time);
      this.paint();
    });
  }

  private takeStep(time: number): void {
    const glide = this.glide!;
    glide.start ||= time;
    const share = Math.min(1, (time - glide.start) / GLIDE_MS);
    this.camera.view = between(glide.from, glide.to, share * share * (3 - 2 * share));
    if (share < 1) return this.redraw();
    this.glide = undefined;
  }
}
