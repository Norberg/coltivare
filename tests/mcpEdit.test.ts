/** @jest-environment node */
import { createMcpHandler } from "../supabase/functions/mcp/handler";
import { makeRecord, parseSnapshot, type Snapshot } from "../src/domain";

const base = "https://dev.example";
const endpoint = `${base}/functions/v1/mcp`;
const account = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const gardenId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const plantId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const plantingId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const objectId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const placementId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const client = "test-client";
const session = "test-session";
const claims = Buffer.from(
  JSON.stringify({
    iss: `${base}/auth/v1`,
    aud: endpoint,
    role: "coltivare_mcp_reader",
    client_id: client,
    session_id: session,
    sub: account,
  }),
).toString("base64url");
const token = `Bearer header.${claims}.signature`;

function setup({ canWrite = true, conflict = false } = {}) {
  let version = 1;
  let records = [
    makeRecord("workspace", account, {
      id: account,
      name: "Test",
      revision: 1,
    }),
    makeRecord("garden", account, {
      id: gardenId,
      name: "Garden",
      width: 12,
      height: 12,
      revision: 1,
    }),
  ];
  let histories: NonNullable<Snapshot["histories"]> = [];
  const save = jest.fn();
  const handler = createMcpHandler(
    base,
    "public-key",
    async (url, request) => {
      if (url.endsWith("/auth/v1/user")) return Response.json({ id: account });
      if (url.endsWith("/coltivare_mcp_access"))
        return Response.json({ canWrite, version });
      if (url.endsWith("/coltivare_mcp_read_workspace"))
        return Response.json({ version, records, histories });
      expect(url).toBe(`${base}/rest/v1/rpc/coltivare_mcp_save`);
      expect(new Headers(request.headers).get("Authorization")).toBe(
        "Bearer server-key",
      );
      const input = JSON.parse(request.body as string);
      expect(input).toMatchObject({
        account,
        client,
        session,
        expected_version: version,
      });
      save(input);
      if (conflict) return new Response(null, { status: 409 });
      records = input.next_records;
      histories = input.next_histories;
      return Response.json(++version);
    },
    base,
    "server-key",
  );
  async function rpc(method: string, params?: unknown) {
    const response = await handler(
      new Request(endpoint, {
        method: "POST",
        headers: { Authorization: token },
        body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
      }),
    );
    return response.json();
  }
  const call = async (name: string, args: object = {}) =>
    (await rpc("tools/call", { name, arguments: args })).result;
  return { rpc, call, save };
}

const geometry = {
  x: 1,
  y: 2,
  width: 1,
  height: 2,
  rotation: 0,
  shape: "rectangle",
};
const operations = [
  { action: "create", id: plantId, kind: "plant", fields: { name: "Ros" } },
  {
    action: "create",
    id: objectId,
    kind: "object",
    fields: { name: "Bädd", gardenId, geometry },
  },
  {
    action: "create",
    id: plantingId,
    kind: "planting",
    fields: { name: "Ros", gardenId, plantId, count: 3 },
  },
  {
    action: "create",
    id: placementId,
    kind: "placement",
    fields: {
      name: "Ros",
      gardenId,
      plantingId,
      objectId,
      geometry,
      startDate: "2027-01-01",
      layer: "actual",
    },
  },
  {
    action: "create",
    kind: "event",
    fields: {
      gardenId,
      targetId: plantingId,
      eventType: "Utplantering",
      date: "2027-01-01",
    },
  },
  {
    action: "create",
    kind: "plantGrid",
    fields: {
      name: "Rutnät",
      gardenId,
      geometry,
      rows: 1,
      columns: 1,
      cellPlantIds: [plantId],
    },
  },
];

function content(result: { content: { text: string }[] }) {
  return JSON.parse(result.content[0].text);
}

test("read-only sessions cannot discover or call write tools", async () => {
  const { rpc, call, save } = setup({ canWrite: false });
  expect(
    (await rpc("tools/list")).result.tools.map((t: { name: string }) => t.name),
  ).toEqual(["lista_poster", "skapa_backup", "arbetsytestatus"]);
  expect(content(await call("arbetsytestatus"))).toEqual({
    version: 1,
    canWrite: false,
  });
  expect(
    (await call("redigera_poster", { expectedVersion: 1, operations })).isError,
  ).toBe(true);
  expect(save).not.toHaveBeenCalled();
});

test("edits related records atomically, undoes and redoes, then restores the original backup", async () => {
  const { rpc, call } = setup();
  const initial = parseSnapshot(content(await call("skapa_backup")));
  expect(
    (await rpc("tools/list")).result.tools.map((t: { name: string }) => t.name),
  ).toContain("aterstall_backup");
  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 1,
        operations,
        gardenId,
      }),
    ).version,
  ).toBe(2);
  expect(
    content(await call("lista_poster", { kind: "placement" })).records,
  ).toHaveLength(1);
  expect(
    content(
      await call("andra_karthistorik", {
        expectedVersion: 2,
        direction: "undo",
        gardenId,
      }),
    ).version,
  ).toBe(3);
  expect(
    content(await call("lista_poster", { kind: "placement" })).records,
  ).toHaveLength(0);
  expect(
    content(
      await call("andra_karthistorik", {
        expectedVersion: 3,
        direction: "redo",
        gardenId,
      }),
    ).version,
  ).toBe(4);
  expect(
    content(await call("lista_poster", { kind: "placement" })).records,
  ).toHaveLength(1);
  expect(
    (await call("aterstall_backup", { expectedVersion: 4, backup: initial }))
      .isError,
  ).toBe(true);
  expect(
    content(
      await call("aterstall_backup", {
        expectedVersion: 4,
        backup: initial,
        replaceWorkspace: true,
      }),
    ).version,
  ).toBe(5);
  const restored = parseSnapshot(content(await call("skapa_backup")));
  expect(restored.records).toEqual(initial.records);
  expect(restored.histories).toEqual(initial.histories);
});

test("a dated move preserves the old placement and restores its entire undo/redo history from backup", async () => {
  const { call } = setup();
  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 1,
        operations,
        gardenId,
      }),
    ).version,
  ).toBe(2);
  const move = [
    { action: "update", id: placementId, fields: { endDate: "2027-06-01" } },
    {
      action: "create",
      kind: "placement",
      fields: {
        name: "Ros",
        gardenId,
        plantingId,
        geometry: { ...geometry, x: 5 },
        startDate: "2027-06-01",
        layer: "actual",
      },
    },
  ];
  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 2,
        operations: move,
        gardenId,
      }),
    ).version,
  ).toBe(3);
  const backup = parseSnapshot(content(await call("skapa_backup")));
  expect(
    backup.records.find((record) => record.id === placementId)?.endDate,
  ).toBe("2027-06-01");
  expect(
    backup.records.filter((record) => record.kind === "placement"),
  ).toHaveLength(2);
  expect(backup.histories?.[0].undo).toHaveLength(2);
  expect(
    content(
      await call("andra_karthistorik", {
        expectedVersion: 3,
        direction: "undo",
        gardenId,
      }),
    ).version,
  ).toBe(4);
  expect(
    content(
      await call("aterstall_backup", {
        expectedVersion: 4,
        backup,
        replaceWorkspace: true,
      }),
    ).version,
  ).toBe(5);
  expect(parseSnapshot(content(await call("skapa_backup"))).histories).toEqual(
    backup.histories,
  );
});

test("refuses invalid batches and stale versions and reports a concurrent commit", async () => {
  const { call, save } = setup({ conflict: true });
  expect(
    (await call("redigera_poster", { expectedVersion: 0, operations })).isError,
  ).toBe(true);
  expect(
    (
      await call("redigera_poster", {
        expectedVersion: 1,
        operations: [
          ...operations,
          {
            action: "update",
            id: gardenId,
            fields: { workspaceId: "other-owner" },
          },
        ],
      })
    ).isError,
  ).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(
    (await call("redigera_poster", { expectedVersion: 1, operations })).isError,
  ).toBe(true);
  expect(save).toHaveBeenCalledTimes(1);
});

test("deletes a map object using the app's linked placement rules", async () => {
  const { call } = setup();
  expect(
    content(await call("redigera_poster", { expectedVersion: 1, operations }))
      .version,
  ).toBe(2);
  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 2,
        operations: [{ action: "delete", id: objectId }],
        gardenId,
      }),
    ).version,
  ).toBe(3);
  expect(
    content(await call("lista_poster", { kind: "placement" })).records[0],
  ).not.toHaveProperty("objectId");
});

test("creates, lists and updates seeds via MCP and rejects unsafe seed links", async () => {
  const { call } = setup();
  const seedId = "77777777-7777-4777-8777-777777777777";
  expect(
    (
      await call("redigera_poster", {
        expectedVersion: 1,
        operations: [
          {
            action: "create",
            id: seedId,
            kind: "seed",
            fields: {
              name: "Tomat",
              variety: "Vilma",
              seedStatus: "wish",
              link: "javascript:alert(1)",
            },
          },
        ],
      })
    ).isError,
  ).toBe(true);

  const created = content(
    await call("redigera_poster", {
      expectedVersion: 1,
      operations: [
        {
          action: "create",
          id: seedId,
          kind: "seed",
          fields: {
            name: "Tomat",
            variety: "Vilma",
            seedStatus: "wish",
            preSowTime: "mar–apr",
            sowTime: "maj",
            transplantTime: "maj–jun",
            harvestTime: "jul–sep",
            supplier: "Impecta",
            price: 39,
            link: "https://example.com/vilma",
            quantity: 1,
            unit: "påse",
            bestBefore: "2028",
          },
        },
      ],
    }),
  );
  expect(created.version).toBe(2);
  expect(created.createdIds).toEqual([seedId]);

  const listed = content(await call("lista_poster", { kind: "seed" }));
  expect(listed.records).toHaveLength(1);
  expect(listed.records[0]).toMatchObject({
    id: seedId,
    name: "Tomat",
    variety: "Vilma",
    seedStatus: "wish",
    preSowTime: "mar–apr",
    sowTime: "maj",
    transplantTime: "maj–jun",
    harvestTime: "jul–sep",
    price: 39,
    link: "https://example.com/vilma",
  });

  const updated = content(
    await call("redigera_poster", {
      expectedVersion: 2,
      operations: [
        {
          action: "update",
          id: seedId,
          fields: { seedStatus: "have", quantity: 2 },
        },
      ],
    }),
  );
  expect(updated.version).toBe(3);
  expect(
    content(await call("lista_poster", { kind: "seed" })).records[0],
  ).toMatchObject({ seedStatus: "have", quantity: 2 });

  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 3,
        operations: [
          ...operations,
          { action: "update", id: plantingId, fields: { seedId } },
        ],
      }),
    ).version,
  ).toBe(4);
  const createdGridId = content(
    await call("lista_poster", { kind: "plantGrid" }),
  ).records[0].id;
  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 4,
        operations: [
          {
            action: "update",
            id: createdGridId,
            fields: { cellSeedIds: [seedId] },
          },
        ],
      }),
    ).version,
  ).toBe(5);
  expect(
    content(await call("lista_poster", { kind: "planting" })).records[0],
  ).toMatchObject({ id: plantingId, seedId });
  expect(
    content(await call("lista_poster", { kind: "plantGrid" })).records[0],
  ).toMatchObject({ id: createdGridId, cellSeedIds: [seedId] });

  expect(
    content(
      await call("redigera_poster", {
        expectedVersion: 5,
        operations: [{ action: "delete", id: seedId }],
      }),
    ).version,
  ).toBe(6);
  expect(
    content(await call("lista_poster", { kind: "planting" })).records[0],
  ).not.toHaveProperty("seedId");
  expect(
    content(await call("lista_poster", { kind: "plantGrid" })).records[0],
  ).toMatchObject({ id: createdGridId, cellSeedIds: [null] });
});
