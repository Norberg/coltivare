const protocolVersions = ["2025-06-18", "2025-03-26"];
const readRpc = "coltivare_mcp_read_workspace";
const recordKinds = [
  "workspace",
  "garden",
  "object",
  "plantGrid",
  "plant",
  "planting",
  "placement",
  "event",
];

const tools = [
  {
    name: "lista_poster",
    description:
      "List records in the signed-in user's cloud workspace, e.g. garden (gardens), planting (plantings) or event (journal). Follow nextOffset until it is null.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: recordKinds },
        gardenId: { type: "string", minLength: 1 },
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["kind"],
      additionalProperties: false,
    },
  },
  {
    name: "skapa_backup",
    description:
      "Export all records and undo/redo history as one restorable Odlingskartan JSON backup. Only call on explicit request; this exposes the entire cloud workspace to the client. Save the exact tool text without summarizing it.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

interface Workspace {
  records: { kind: string; id: string; gardenId?: string }[];
  histories: unknown[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function json(value: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store");
  return Response.json(value, { status, headers: responseHeaders });
}

function rpcError(id: unknown, code: number, message: string, status = 200) {
  return json({ jsonrpc: "2.0", id, error: { code, message } }, status);
}

function rpcResult(id: unknown, result: unknown) {
  return json({ jsonrpc: "2.0", id, result });
}

function toolResult(id: unknown, text: string, isError = false) {
  return rpcResult(id, { content: [{ type: "text", text }], isError });
}

function tokenSubject(authorization: string, issuer: string, audience: string) {
  try {
    const match = /^Bearer [\w-]+\.([\w-]+)\.[\w-]+$/i.exec(authorization);
    if (!match) return undefined;
    const payload = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims: unknown = JSON.parse(atob(payload));
    if (!isObject(claims)) return undefined;
    if (
      claims.iss === issuer &&
      claims.aud === audience &&
      claims.role === "coltivare_mcp_reader" &&
      typeof claims.sub === "string" &&
      typeof claims.client_id === "string" &&
      claims.client_id &&
      typeof claims.session_id === "string" &&
      claims.session_id
    ) {
      return claims.sub;
    }
  } catch {
    return undefined;
  }
}

function backup(workspace: Workspace) {
  if (!workspace.records.some((record) => record.kind === "workspace"))
    return null;
  return JSON.stringify({
    schemaVersion: 1,
    exportKind: "workspace",
    exportedAt: new Date().toISOString(),
    records: workspace.records,
    histories: workspace.histories,
  });
}

function integerInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  );
}

export function createMcpHandler(
  supabaseUrl: string,
  anonKey: string,
  fetchUpstream: (url: string, init: RequestInit) => Promise<Response> = fetch,
  publicUrl = supabaseUrl,
) {
  const base = supabaseUrl.replace(/\/$/, "");
  const publicBase = publicUrl.replace(/\/$/, "");
  const issuer = `${publicBase}/auth/v1`;
  const resource = `${publicBase}/functions/v1/mcp`;
  const metadataUrl = `${resource}/oauth-protected-resource`;

  function unauthorized() {
    return json({ error: "Sign in via OAuth to use Odlingskartan MCP." }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl}", scope="email"`,
    });
  }

  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname.replace(/\/$/, "");
    if (
      path.endsWith("/mcp/oauth-protected-resource") &&
      request.method === "GET"
    ) {
      return json({
        resource,
        authorization_servers: [issuer],
        bearer_methods_supported: ["header"],
        scopes_supported: ["email"],
      });
    }
    const isBackup = path.endsWith("/mcp/backup");
    if (!isBackup && !path.endsWith("/mcp"))
      return json({ error: "Not found" }, 404);
    // This endpoint is for server-to-server clients, not cross-origin browser requests.
    if (request.headers.has("Origin"))
      return json({ error: "Origin not allowed" }, 403);
    const allowedMethod = isBackup ? "GET" : "POST";
    if (request.method !== allowedMethod) {
      return json({ error: "Method not allowed" }, 405, {
        Allow: allowedMethod,
      });
    }
    const authorization = request.headers.get("Authorization");
    if (!authorization) return unauthorized();
    // Unverified claims are only a rejection filter. Supabase Auth verifies the
    // signature, expiry and session before we trust them or read any records.
    const subject = tokenSubject(authorization, issuer, resource);
    if (!subject) return unauthorized();
    const headers = { apikey: anonKey, Authorization: authorization };

    async function upstream(path: string, options?: RequestInit) {
      return await fetchUpstream(`${base}${path}`, {
        ...options,
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    }

    async function readWorkspace(): Promise<Workspace> {
      const response = await upstream(`/rest/v1/rpc/${readRpc}`, {
        method: "GET",
      });
      if (!response.ok) throw new Error("Could not read workspace");
      const workspace = await response.json();
      if (
        !Array.isArray(workspace?.records) ||
        !Array.isArray(workspace?.histories)
      ) {
        throw new Error("Unexpected workspace format");
      }
      return workspace;
    }

    try {
      // Verify the credential is a user token even for MCP requests that do not read data.
      const user = await upstream("/auth/v1/user");
      if (user.status === 400 || user.status === 401 || user.status === 403)
        return unauthorized();
      if (!user.ok) throw new Error("Could not reach Auth");
      if ((await user.json())?.id !== subject) return unauthorized();

      if (isBackup) {
        const content = backup(await readWorkspace());
        if (content === null)
          return json({ error: "No saved cloud workspace" }, 404);
        return new Response(content, {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
            "Content-Disposition":
              'attachment; filename="odlingskartan-backup.json"',
          },
        });
      }
    } catch {
      return json({ error: "Supabase is unavailable" }, 502);
    }

    const version = request.headers.get("MCP-Protocol-Version");
    if (version && !protocolVersions.includes(version)) {
      return json({ error: "Unsupported MCP protocol version" }, 400);
    }
    const message: unknown = await request.json().catch(() => undefined);
    if (message === undefined)
      return rpcError(null, -32700, "Parse error", 400);
    if (
      !isObject(message) ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string"
    ) {
      return rpcError(null, -32600, "Invalid request", 400);
    }
    const { id, method, params } = message;
    if (id === undefined) return new Response(null, { status: 202 });
    if (typeof id !== "string" && typeof id !== "number") {
      return rpcError(null, -32600, "Invalid request id", 400);
    }

    if (method === "initialize") {
      const requestedVersion = isObject(params)
        ? params.protocolVersion
        : undefined;
      if (typeof requestedVersion !== "string")
        return rpcError(id, -32602, "Missing protocolVersion");
      return rpcResult(id, {
        protocolVersion: protocolVersions.includes(requestedVersion)
          ? requestedVersion
          : protocolVersions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "odlingskartan", version: "0.1.0" },
      });
    }
    if (method === "ping") return rpcResult(id, {});
    if (method === "tools/list") return rpcResult(id, { tools });
    if (method !== "tools/call")
      return rpcError(id, -32601, "Method not found");
    if (!isObject(params))
      return rpcError(id, -32602, "Invalid tool parameters");
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!isObject(args)) return rpcError(id, -32602, "Invalid tool arguments");

    try {
      if (params.name === "skapa_backup") {
        if (Object.keys(args).length)
          return rpcError(id, -32602, "Backup takes no arguments");
        const content = backup(await readWorkspace());
        return content === null
          ? toolResult(id, "No saved cloud workspace", true)
          : toolResult(id, content);
      }
      if (params.name !== "lista_poster")
        return rpcError(id, -32602, "Unknown tool");
      const { kind, gardenId, offset = 0, limit = 25 } = args;
      if (
        Object.keys(args).some(
          (key) => !["kind", "gardenId", "offset", "limit"].includes(key),
        ) ||
        typeof kind !== "string" ||
        !recordKinds.includes(kind) ||
        (gardenId !== undefined &&
          (typeof gardenId !== "string" || !gardenId)) ||
        !integerInRange(offset, 0, Number.MAX_SAFE_INTEGER) ||
        !integerInRange(limit, 1, 100)
      ) {
        return rpcError(id, -32602, "Invalid record filter or pagination");
      }
      const workspace = await readWorkspace();
      const matching = workspace.records.filter(
        (record) =>
          record.kind === kind &&
          (gardenId === undefined ||
            (kind === "garden" ? record.id : record.gardenId) === gardenId),
      );
      const records = matching.slice(offset, offset + limit);
      return toolResult(
        id,
        JSON.stringify({
          records,
          nextOffset:
            offset + records.length < matching.length
              ? offset + records.length
              : null,
        }),
      );
    } catch {
      return toolResult(id, "Could not read workspace", true);
    }
  };
}
