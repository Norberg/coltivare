import { createMcpHandler } from "./handler.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
if (!supabaseUrl || !anonKey) throw new Error("Missing Supabase configuration");

const publicUrl = Deno.env.get("MCP_PUBLIC_SUPABASE_URL") ?? supabaseUrl;
Deno.serve(
  createMcpHandler(
    supabaseUrl,
    anonKey,
    fetch,
    publicUrl,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  ),
);
