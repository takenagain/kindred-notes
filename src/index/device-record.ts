// The storage of this device: one record in a small database of the app, outside the vault, so sync never sees it.
import type { DeviceRecord, Kept } from "./own-notes";

const STORE = "kept";
const KEY = "notes";
// WebKit sometimes never answers after the app was in the background. The caller goes on without the record then.
const READ_MS = 3_000;
const WRITE_MS = 20_000;

export class AppDatabase implements DeviceRecord {
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly name: string) {}

  read(): Promise<Kept | undefined> {
    return this.enqueue(READ_MS, "readonly", (store) => store.get(KEY) as IDBRequest<Kept | undefined>);
  }

  async write(kept: Kept): Promise<void> {
    await this.enqueue(WRITE_MS, "readwrite", (store) => store.put(kept, KEY));
  }

  async remove(): Promise<void> {
    await this.enqueue(WRITE_MS, "readwrite", (store) => store.delete(KEY));
  }

  // One after the other, in the order of the calls.
  private enqueue<T>(limit: number, mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const answer = this.last.then(() => inTime(this.run(mode, ask), limit));
    this.last = answer.catch(() => undefined);
    return answer;
  }

  // Opened for every request: a connection that is kept open does not survive the background on an iPad.
  private async run<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const opening = indexedDB.open(this.name, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error("The storage cannot be opened."));
    });
    try {
      const work = database.transaction(STORE, mode);
      const request = ask(work.objectStore(STORE));
      await new Promise<void>((resolve, reject) => {
        work.oncomplete = () => resolve();
        work.onabort = work.onerror = () => reject(work.error ?? new Error("The storage did not take the record."));
      });
      return request.result;
    } finally {
      database.close();
    }
  }
}

function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The storage does not answer.")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
