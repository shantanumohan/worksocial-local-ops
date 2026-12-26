import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ConsortiumJournal<T> = {
  read(): T[];
  write(records: T[]): void;
};

/** Single-process snapshot journal; not a distributed lock or provider exactly-once guarantee. */
export function createFileConsortiumJournal<T>(stateDir: string): ConsortiumJournal<T> {
  const path = join(stateDir, "consortium-missions.json");
  return {
    read() {
      if (!existsSync(path)) return [];
      const state = JSON.parse(readFileSync(path, "utf8")) as { version: number; missions: T[] };
      if (state.version !== 1 || !Array.isArray(state.missions)) {
        throw new Error("Unsupported consortium journal; refusing to discard persisted missions");
      }
      return state.missions;
    },
    write(missions) {
      mkdirSync(stateDir, { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      const fd = openSync(tmp, "w", 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ version: 1, missions }), "utf8");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, path);
      const dir = openSync(stateDir, "r");
      try { fsyncSync(dir); } finally { closeSync(dir); }
    },
  };
}
