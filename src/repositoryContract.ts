import type { Change, History, RecordData, Snapshot } from "./domain.ts";

export interface Repository {
  list(): Promise<RecordData[]>;
  commit(changes: Change[], gardenId?: string): Promise<void>;
  travel(gardenId: string, direction: "undo" | "redo"): Promise<void>;
  history(gardenId: string): Promise<History>;
  export(gardenId?: string): Promise<Snapshot>;
  import(value: unknown, options?: { replaceWorkspace?: boolean }): Promise<void>;
  subscribe(listener: () => void): () => void;
  close(): Promise<void>;
}
