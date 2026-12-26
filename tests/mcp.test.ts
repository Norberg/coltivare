/** @jest-environment node */
import { createMcpHandler } from "../supabase/functions/mcp/handler";
import { makeRecord, parseSnapshot } from "../src/domain";

const endpoint = "https://dev.example/functions/v1/mcp";
const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const workspace = makeRecord("workspace", workspaceId, {
  id: workspaceId,
  name: "Test",
  revision: 1,
});
const garden = makeRecord("garden", workspaceId, {
  name: "Testträdgård",
  width: 10,
  height: 10,
  revision: 1,
});
const records = [workspace, garden];
const histories = [
  { id: garden.id, undo: [[{ after: garden }]], redo: [[{ before: garden }]] },
];

function testToken(overrides = {}) {
  const claims = Buffer.from(
    JSON.stringify({
      iss: "https://dev.example/auth/v1",
      aud: endpoint,
      role: "coltivare_mcp_reader",
      client_id: "pi",
      session_id: "test-session",
      sub: "test-user",
      ...overrides,
    }),
  ).toString("base64url");
  return `Bearer header.${claims}.signature`;
}

function fixture(data = { records, histories }, validToken = true) {
  const fetchUpstream = jest.fn(async (url: string, init?: RequestInit) => {
    expect(init?.headers).toEqual({
      apikey: "public-key",
      Authorization: testToken(),
    });
    if (url === "https://dev.example/auth/v1/user") {
      return validToken
        ? Response.json({ id: "test-user" })
        : new Response(null, { status: 401 });
    }
    expect(url).toBe(
      "https://dev.example/rest/v1/rpc/coltivare_mcp_read_workspace",
    );
    expect(init?.method).toBe("GET");
    return Response.json(data);
  });
  const handler = createMcpHandler(
    "https://dev.example",
    "public-key",
    fetchUpstream,
  );
  const headers = { Authorization: testToken() };
  return {
    handler,
    fetchUpstream,
    download: () => handler(new Request(`${endpoint}/backup`, { headers })),
    call: (method: string, params?: unknown, id: number | null = 1) =>
      handler(
        new Request(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            ...(id === null ? {} : { id }),
            method,
            params,
          }),
        }),
      ),
  };
}

test("negotiates MCP, accepts initialized notification and exposes only read tools", async () => {
  const { call, fetchUpstream } = fixture();
  const init = await (
    await call("initialize", { protocolVersion: "2025-06-18" })
  ).json();
  expect(init.result.protocolVersion).toBe("2025-06-18");
  expect(
    (await call("notifications/initialized", undefined, null)).status,
  ).toBe(202);
  const { result } = await (await call("tools/list")).json();
  expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual([
    "lista_poster",
    "skapa_backup",
  ]);
  const denied = await (
    await call("tools/call", { name: "delete_workspace" })
  ).json();
  expect(denied.error.code).toBe(-32602);
  const otherOwner = await (
    await call("tools/call", {
      name: "skapa_backup",
      arguments: { ownerId: "someone-else" },
    })
  ).json();
  expect(otherOwner.error.code).toBe(-32602);
  expect(
    fetchUpstream.mock.calls.every(([url]) => url.endsWith("/auth/v1/user")),
  ).toBe(true);
});

test("filters records to the requested type and garden", async () => {
  const { call } = fixture();
  const { result } = await (
    await call("tools/call", {
      name: "lista_poster",
      arguments: { kind: "garden", gardenId: garden.id, limit: 1 },
    })
  ).json();
  expect(JSON.parse(result.content[0].text)).toEqual({
    records: [garden],
    nextOffset: null,
  });
});

test("both backup paths preserve records and undo/redo in the app's import format", async () => {
  const { call, download } = fixture();
  const { result } = await (
    await call("tools/call", { name: "skapa_backup" })
  ).json();
  expect(result.isError).toBe(false);
  const response = await download();
  expect(response.headers.get("Content-Disposition")).toContain("attachment");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  for (const raw of [
    JSON.parse(result.content[0].text),
    await response.json(),
  ]) {
    expect(parseSnapshot(raw)).toMatchObject({
      exportKind: "workspace",
      records,
      histories,
    });
  }
});

test("missing or invalid credentials cannot read records", async () => {
  const { handler, download, fetchUpstream } = fixture(undefined, false);
  expect((await handler(new Request(`${endpoint}/backup`))).status).toBe(401);
  expect(fetchUpstream).not.toHaveBeenCalled();
  expect((await download()).status).toBe(401);
  expect(fetchUpstream).toHaveBeenCalledTimes(1);
});

test("publishes OAuth discovery without exposing data or trusting off-audience tokens", async () => {
  const { handler, fetchUpstream } = fixture();
  const backupUrl = `${endpoint}/backup`;
  const challenge = await handler(new Request(backupUrl));
  expect(challenge.headers.get("WWW-Authenticate")).toContain(
    `resource_metadata="${endpoint}/oauth-protected-resource"`,
  );
  const response = await handler(
    new Request(`${endpoint}/oauth-protected-resource`),
  );
  expect(await response.json()).toMatchObject({
    resource: endpoint,
    authorization_servers: ["https://dev.example/auth/v1"],
  });
  for (const overrides of [
    { aud: "authenticated" },
    { role: "authenticated" },
    { client_id: null },
  ]) {
    expect(
      (
        await handler(
          new Request(backupUrl, {
            headers: { Authorization: testToken(overrides) },
          }),
        )
      ).status,
    ).toBe(401);
  }
  expect(fetchUpstream).not.toHaveBeenCalled();
});

test("an uninitialized account does not get an invalid backup file", async () => {
  const { call, download } = fixture({ records: [], histories: [] });
  expect((await download()).status).toBe(404);
  const { result } = await (
    await call("tools/call", { name: "skapa_backup" })
  ).json();
  expect(result.isError).toBe(true);
});
