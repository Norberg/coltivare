import { deleteRecordChanges } from "../../../src/deleteRecord.ts";
import {
  DomainError,
  makeRecord,
  parseSnapshot,
  type Change,
  type RecordData,
} from "../../../src/domain.ts";
import { WorkspaceState } from "../../../src/workspaceState.ts";
import { isObject, recordKinds } from "./values.ts";

const version = { type: "integer", minimum: 0 };
const gardenId = { type: "string" };

export const editTools = [
  {
    name: "redigera_poster",
    description:
      "Save an atomic batch of creates, patches and deletes. Use arbetsytestatus to get expectedVersion first. Supports all record kinds and fields: gardens, objects, grids, plant catalogue, seeds (fröer: name, variety, seedStatus have/wish/empty, plantId, preSowTime, sowTime, transplantTime, harvestTime, supplier, price, link, quantity, unit, bestBefore, notes), mixed plantings (optional seedId links a planting to a seed), placements and journal. Read existing records first. A physical move ends the old placement and creates a new one in one batch; a drawing correction only patches geometry. Use caller-chosen UUIDs to link new records in the same batch. Pass gardenId to make map edits undoable. Ask before deleting.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: "object",
      required: ["expectedVersion", "operations"],
      additionalProperties: false,
      properties: {
        expectedVersion: version,
        gardenId,
        operations: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: {
            oneOf: [
              {
                type: "object",
                required: ["action", "kind", "fields"],
                additionalProperties: false,
                properties: {
                  action: { const: "create" },
                  id: { type: "string" },
                  kind: {
                    enum: recordKinds.filter((kind) => kind !== "workspace"),
                  },
                  fields: {
                    type: "object",
                    description:
                      "Record fields e.g. name, width, height, gardenId, geometry, plantId, seedId, additionalPlants, cellPlantIds, cellSeedIds, targetId, eventType and date. A planting gets its primary snapshot from plantId when omitted.",
                  },
                },
              },
              {
                type: "object",
                required: ["action", "id", "fields"],
                additionalProperties: false,
                properties: {
                  action: { const: "update" },
                  id: { type: "string" },
                  fields: {
                    type: "object",
                    description: "Fields to change. Omit unchanged fields.",
                  },
                  clearFields: {
                    type: "array",
                    items: { type: "string" },
                    description:
                      "Optional fields to remove, e.g. endDate or objectId.",
                  },
                },
              },
              {
                type: "object",
                required: ["action", "id"],
                additionalProperties: false,
                properties: {
                  action: { const: "delete" },
                  id: { type: "string" },
                },
              },
            ],
          },
        },
      },
    },
  },
  {
    name: "andra_karthistorik",
    description:
      "Undo or redo one recorded map edit in the specified garden. Get expectedVersion from arbetsytestatus first.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: "object",
      required: ["expectedVersion", "gardenId", "direction"],
      additionalProperties: false,
      properties: {
        expectedVersion: version,
        gardenId,
        direction: { enum: ["undo", "redo"] },
      },
    },
  },
  {
    name: "aterstall_backup",
    description:
      "Import the exact Odlingskartan backup JSON. Full workspace backups restore records and undo/redo history; garden exports are imported as a copy. For an occupied workspace, obtain a fresh backup and explicit user approval before setting replaceWorkspace to true. Get expectedVersion from arbetsytestatus first. Do not reconstruct the backup from a summary.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: "object",
      required: ["expectedVersion", "backup"],
      additionalProperties: false,
      properties: {
        expectedVersion: version,
        backup: { type: "object" },
        replaceWorkspace: { type: "boolean", default: false },
      },
    },
  },
];

const managedFields = [
  "id",
  "kind",
  "workspaceId",
  "revision",
  "createdAt",
  "updatedAt",
];
const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

function keysAllowed(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}

function invalid(message: string): never {
  throw new DomainError("validation", message);
}

export async function editWorkspace(
  state: WorkspaceState,
  tool: string,
  args: Record<string, unknown>,
) {
  if (tool === "aterstall_backup") {
    if (
      !keysAllowed(args, ["expectedVersion", "backup", "replaceWorkspace"]) ||
      (args.replaceWorkspace !== undefined &&
        typeof args.replaceWorkspace !== "boolean")
    )
      invalid("Invalid backup arguments");
    const backup = parseSnapshot(args.backup);
    if (args.replaceWorkspace && backup.exportKind !== "workspace")
      invalid("Replacing the workspace requires a full backup");
    if (backup.exportKind === "garden") await state.list();
    await state.import(backup, {
      replaceWorkspace: args.replaceWorkspace === true,
    });
    return { changed: true };
  }

  const records = await state.list();
  const workspace = records.find((record) => record.kind === "workspace")!;
  const gardenId = args.gardenId;
  if (
    gardenId !== undefined &&
    (typeof gardenId !== "string" || !uuid.test(gardenId))
  )
    invalid("Invalid garden ID");
  if (tool === "andra_karthistorik") {
    if (
      !keysAllowed(args, ["expectedVersion", "gardenId", "direction"]) ||
      typeof gardenId !== "string" ||
      (args.direction !== "undo" && args.direction !== "redo")
    )
      invalid("Invalid history arguments");
    const history = await state.history(gardenId);
    if (!history[args.direction].length) return { changed: false };
    await state.travel(gardenId, args.direction);
    return { changed: true };
  }

  if (
    !keysAllowed(args, ["expectedVersion", "gardenId", "operations"]) ||
    !Array.isArray(args.operations) ||
    !args.operations.length ||
    args.operations.length > 200
  )
    invalid("Provide 1–200 record operations");
  const current = new Map(records.map((record) => [record.id, record]));
  const original = new Map(current);
  const touched = new Set<string>();
  const createdIds: string[] = [];
  for (const operation of args.operations) {
    if (!isObject(operation)) invalid("Invalid record operation");
    const { action, id, kind, fields, clearFields } = operation;
    if (id !== undefined && (typeof id !== "string" || !uuid.test(id)))
      invalid("Invalid record ID");
    if (action === "delete") {
      if (!keysAllowed(operation, ["action", "id"]) || typeof id !== "string")
        invalid("Invalid delete operation");
      const record = current.get(id);
      if (!record) invalid("Record not found");
      for (const change of deleteRecordChanges(record, [...current.values()])) {
        const targetId = change.before!.id;
        touched.add(targetId);
        if (change.after) current.set(targetId, change.after);
        else current.delete(targetId);
      }
      continue;
    }
    if (
      !isObject(fields) ||
      Object.keys(fields).some((key) => managedFields.includes(key))
    )
      invalid("Record fields cannot change identity or metadata");
    if (action === "create") {
      if (
        !keysAllowed(operation, ["action", "id", "kind", "fields"]) ||
        !recordKinds.includes(kind as RecordData["kind"]) ||
        kind === "workspace"
      )
        invalid("Invalid create operation");
      const record = makeRecord(
        kind as RecordData["kind"],
        workspace.id,
        fields,
      );
      if (typeof id === "string") record.id = id;
      if (current.has(record.id) || original.has(record.id))
        invalid("Record ID already exists");
      current.set(record.id, record);
      touched.add(record.id);
      createdIds.push(record.id);
    } else if (action === "update") {
      if (
        !keysAllowed(operation, ["action", "id", "fields", "clearFields"]) ||
        typeof id !== "string"
      )
        invalid("Invalid update operation");
      const record = current.get(id);
      if (!record) invalid("Record not found");
      const next = { ...record, ...fields };
      if (clearFields !== undefined) {
        if (
          !Array.isArray(clearFields) ||
          clearFields.some(
            (key) =>
              typeof key !== "string" ||
              [
                ...managedFields,
                "name",
                "notes",
                "__proto__",
                "constructor",
              ].includes(key),
          )
        )
          invalid("Only optional fields can be cleared");
        for (const key of clearFields) Reflect.deleteProperty(next, key);
      }
      current.set(id, next);
      touched.add(id);
    } else invalid("Unknown record operation");
  }

  const changes: Change[] = [];
  for (const id of touched) {
    const before = original.get(id);
    const after = current.get(id);
    if (!before && !after) continue;
    if (after?.kind === "planting" && after.plantId && !after.snapshot) {
      const plant = current.get(after.plantId);
      if (plant?.kind === "plant") after.snapshot = structuredClone(plant);
    }
    changes.push({ before, after });
  }
  const historyGarden = typeof gardenId === "string" ? gardenId : undefined;
  if (
    historyGarden &&
    (!(
      current.get(historyGarden)?.kind === "garden" ||
      original.get(historyGarden)?.kind === "garden"
    ) ||
      changes.some(({ before, after }) =>
        [before, after].some(
          (record) =>
            record &&
            record.id !== historyGarden &&
            record.gardenId !== historyGarden &&
            record.kind !== "plant" &&
            record.kind !== "seed" &&
            !(
              record.kind === "workspace" &&
              [before?.lastGardenId, after?.lastGardenId].includes(
                historyGarden,
              )
            ),
        ),
      ))
  )
    invalid("History garden does not match the edited records");
  if (changes.length) await state.commit(changes, historyGarden);
  return {
    changed: changes.length > 0,
    createdIds: createdIds.filter((id) => current.has(id)),
  };
}
