import type { Kind } from "../../../src/domain.ts";

export const recordKinds: Kind[] = [
  "workspace",
  "garden",
  "object",
  "plantGrid",
  "plant",
  "seed",
  "planting",
  "placement",
  "event",
];

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
