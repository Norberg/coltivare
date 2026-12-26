import { useState } from "react";
import type { OAuthGrant, SupabaseClient } from "@supabase/supabase-js";

export function McpConnectionGuide({
  supabaseUrl,
  client,
}: {
  supabaseUrl: string;
  client?: SupabaseClient;
}) {
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/mcp`;
  const shellEndpoint = `'${endpoint.replace(/'/g, "'\\''")}'`;
  const [grants, setGrants] = useState<OAuthGrant[]>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function loadGrants() {
    if (!client) return;
    setBusy(true);
    setStatus("");
    try {
      const { data, error } = await client.auth.oauth.listGrants();
      if (error || !data) throw new Error("Could not list grants");
      setGrants(data);
    } catch {
      setStatus("Det gick inte att hämta anslutna klienter.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeGrant(clientId: string) {
    if (!client) return;
    setBusy(true);
    setStatus("");
    try {
      const { error } = await client.auth.oauth.revokeGrant({ clientId });
      if (error) throw error;
      setGrants((current) =>
        current?.filter((grant) => grant.client.id !== clientId),
      );
      setStatus("Klientens åtkomst har återkallats.");
    } catch {
      setStatus("Det gick inte att återkalla åtkomsten. Försök igen.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mcp-connection-guide">
      <h2>Anslut en MCP-klient</h2>
      <p>
        Anslut en betrodd AI-assistent till din molnarbetsyta. Välj mellan
        enbart läsning och läsning med skrivbehörighet. Lokala data i
        webbläsaren delas inte.
      </p>
      <ol>
        <li>
          Lägg till servern i din klient som <strong>Streamable HTTP</strong>:{" "}
          <code>{endpoint}</code>
        </li>
        <li>
          Välj <strong>Logga in</strong> i klienten. Logga in som vanligt, välj
          behörighet och godkänn åtkomsten i webbläsaren. Läsning är förvalt. Om
          du vill byta behörighet senare, återkalla åtkomsten här och logga in
          på nytt i klienten.
        </li>
        <li>
          Gå tillbaka till klienten och be den lista dina trädgårdar eller skapa
          en backup.
        </li>
      </ol>
      <details>
        <summary>Kommandon för Pi</summary>
        <pre>
          <code>{`pi mcp add odlingskartan --url ${shellEndpoint}
pi mcp login odlingskartan
pi mcp list`}</code>
        </pre>
        <p>
          Om Pi redan är öppet, kör <code>/reload</code> för att läsa in
          anslutningen.
        </p>
      </details>
      <p>
        Vill du spara en komplett JSON-fil direkt till din enhet, välj{" "}
        <strong>Säkerhetskopiera allt</strong> i molnläget ovan. Förvara filen
        privat.
      </p>
      {client && (
        <>
          <h3>Anslutna klienter</h3>
          <button onClick={() => void loadGrants()} disabled={busy}>
            Visa anslutna klienter
          </button>
          {grants?.length === 0 && <p>Du har inga anslutna klienter.</p>}
          {grants && grants.length > 0 && (
            <ul>
              {grants.map(({ client: grantClient }) => (
                <li key={grantClient.id}>
                  {grantClient.name || "Namnlös klient"}{" "}
                  <button
                    disabled={busy}
                    onClick={() => void revokeGrant(grantClient.id)}
                    aria-label={`Återkalla åtkomst för ${grantClient.name || "namnlös klient"}`}
                  >
                    Återkalla åtkomst
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p role="status">{status}</p>
        </>
      )}
    </section>
  );
}
