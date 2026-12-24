// The surroundings of a note: the notes around it stay lit, the others step back. A chip shows the note; the chip, Escape
// or "Show everything" ends it. What the map draws is the page's: this only keeps which note it is about.
import { noteTitle } from "../text/prepare";
import type { Area } from "./camera";

export interface SurroundHost {
  area(path: string): Area | undefined; // the area around the note; undefined when there is nothing to show
  hideCard(): void;
  showChip(title: string): void;
  hideChip(): void;
  apply(): void;
  glide(area: Area): void;
}

export class Surroundings {
  path: string | undefined; // the note whose surroundings are shown

  constructor(private readonly host: SurroundHost) {}

  start(path: string): void {
    const area = this.host.area(path);
    if (!area) return;
    this.path = path;
    this.host.hideCard();
    this.host.showChip(noteTitle(path));
    this.host.apply();
    this.host.glide(area);
  }

  // Puts back the surroundings that the page had when it was left. No glide: the camera is put back as it was too.
  restore(path: string): void {
    if (!this.host.area(path)) return;
    this.path = path;
    this.host.showChip(noteTitle(path));
    this.host.apply();
  }

  end(): void {
    if (this.path === undefined) return;
    this.path = undefined;
    this.host.hideChip();
    this.host.apply();
  }
}
