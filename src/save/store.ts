import { migrate, type SaveState } from "./schema";

const KEY = "lastward.save.v1";

export interface SaveStore {
  load(): SaveState | null;
  save(state: SaveState): void;
  clear(): void;
  /** true when a real browser storage is backing this store */
  persistent: boolean;
}

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

/**
 * localStorage is the primary store (synchronous, offline, survives reloads and
 * a Capacitor WebView restart). Everything that touches it goes through here so
 * the IndexedDB mirror can be added later without touching game code.
 */
export function createStore(storage?: Storage): SaveStore {
  let backend: Storage;
  let persistent = false;
  try {
    backend = storage ?? window.localStorage;
    const probe = "__lastward_probe__";
    backend.setItem(probe, "1");
    backend.removeItem(probe);
    persistent = true;
  } catch {
    backend = new MemoryStorage();
    persistent = false;
  }

  return {
    persistent,
    load() {
      const raw = backend.getItem(KEY);
      if (!raw) return null;
      try {
        return migrate(JSON.parse(raw));
      } catch {
        return null;
      }
    },
    save(state) {
      state.updatedAt = Date.now();
      try {
        backend.setItem(KEY, JSON.stringify(state));
      } catch {
        /* storage full or blocked: the run continues, the save does not */
      }
    },
    clear() {
      backend.removeItem(KEY);
    },
  };
}
