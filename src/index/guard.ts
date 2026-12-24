// Says when a device that only reads the index may work out notes itself. WebKit tells a page neither how much memory is
// left nor how hot the device is, so the rules use what can be known: the app is in front, the time that the work took,
// and whether the app was ended in the middle of it.

export interface GuardParts {
  on(): boolean; // the switch in the settings of this device
  visible(): boolean;
  recall(): unknown; // what "remember" kept on this device, also after the app was ended
  remember(value: typeof WORKING | number | null): void;
}

const WORKING = "working";
const HOUR = 60 * 60_000;
const MOST_MS = 3 * 60_000; // of work in an hour. A slow or hot device gets less done in it.
const AFTER_CRASH_MS = 24 * HOUR;

export type Reason = "" | "off" | "memory" | "time";

export class Guard {
  private marked = false;
  private crashed: number; // when a start found the mark of unfinished work
  private hour = -Infinity; // when the hour began that is counted now
  private used = 0;

  constructor(private readonly parts: GuardParts) {
    const kept = parts.recall();
    this.crashed = typeof kept === "number" ? kept : -Infinity;
    if (kept !== WORKING) return;
    this.crashed = Date.now();
    parts.remember(this.crashed);
  }

  // Why there is no work, for the settings page. Empty while the app is in the background: that ends by itself.
  get reason(): Reason {
    if (!this.parts.on()) return "off";
    if (Date.now() - this.crashed < AFTER_CRASH_MS) return "memory";
    return Date.now() - this.hour < HOUR && this.used >= MOST_MS ? "time" : "";
  }

  get isOn(): boolean {
    return this.parts.on();
  }

  // The app is in front. Reading and comparing notes needs no more than that.
  awake(): boolean {
    return this.parts.visible() && this.parts.on();
  }

  // The model may work.
  may(): boolean {
    return this.awake() && this.reason === "";
  }

  // Before the model is asked. If the app is ended now, the next start finds the mark.
  start(): void {
    if (this.marked) return;
    this.marked = true;
    this.parts.remember(WORKING);
  }

  spent(ms: number): void {
    if (Date.now() - this.hour >= HOUR) {
      this.hour = Date.now();
      this.used = 0;
    }
    this.used += ms;
  }

  // After the work, and when the app goes to the background: iPadOS may end it there, and that is no fault of the work.
  stop(): void {
    if (!this.marked) return;
    this.marked = false;
    this.parts.remember(null);
  }

  // The user switched it on again.
  forget(): void {
    this.crashed = this.hour = -Infinity;
    this.used = 0;
    this.marked = false;
    this.parts.remember(null);
  }
}
