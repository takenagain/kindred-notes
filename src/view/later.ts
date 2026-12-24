// A call that waits for a pause and can be cancelled. The filter waits until typing stops; cancelling it when the panel
// is rebuilt means that an old text can never be written over a restored default.
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export class Later {
  private id: unknown;

  constructor(private readonly timers: Timers) {}

  schedule(run: () => void, ms: number): void {
    this.cancel();
    this.id = this.timers.setTimeout(() => {
      this.id = undefined;
      run();
    }, ms);
  }

  cancel(): void {
    if (this.id === undefined) return;
    this.timers.clearTimeout(this.id);
    this.id = undefined;
  }
}
