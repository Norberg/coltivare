import { useEffect, useRef, useState } from "react";
import type {
  OAuthAuthorizationDetails,
  SupabaseClient,
} from "@supabase/supabase-js";

function returnToClient(address: string) {
  const url = new URL(address);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password
  ) {
    throw new Error("Unsupported OAuth callback");
  }
  window.location.replace(url.href);
}

export function McpConsent({
  client,
  authorizationId,
}: {
  client: SupabaseClient;
  authorizationId: string;
}) {
  const pending = useRef<
    ReturnType<typeof client.auth.oauth.getAuthorizationDetails> | undefined
  >(undefined);
  const [details, setDetails] = useState<OAuthAuthorizationDetails>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    pending.current ??=
      client.auth.oauth.getAuthorizationDetails(authorizationId);
    void pending.current
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) throw new Error("Authorization unavailable");
        if ("redirect_url" in data) returnToClient(data.redirect_url);
        else setDetails(data);
      })
      .catch(() => {
        if (active)
          setError("Begäran kunde inte öppnas. Börja om från MCP-klienten.");
      });
    return () => {
      active = false;
    };
  }, [client, authorizationId]);

  async function decide(allow: boolean) {
    setBusy(true);
    setError("");
    try {
      const options = { skipBrowserRedirect: true };
      const result = allow
        ? await client.auth.oauth.approveAuthorization(authorizationId, options)
        : await client.auth.oauth.denyAuthorization(authorizationId, options);
      if (result.error || !result.data)
        throw new Error("Authorization unavailable");
      returnToClient(result.data.redirect_url);
    } catch {
      setError(
        "Det gick inte att slutföra begäran. Försök igen från MCP-klienten.",
      );
      setBusy(false);
    }
  }

  return (
    <main className="page cloud-login">
      <h1>Godkänn MCP-anslutning</h1>
      {details ? (
        <>
          <p>
            <strong>{details.client.name || "En MCP-klient"}</strong> vill läsa
            och säkerhetskopiera din molnarbetsyta. Klienten kan inte ändra
            eller radera odlingsdata.
          </p>
          <p>
            Inloggad som {details.user.email}. Fortsätt bara om du nyss startade
            anslutningen och litar på klienten.
          </p>
          <p>
            Klientens returadress: <code>{details.redirect_uri}</code>
          </p>
          {details.scope && (
            <p>
              Begärda kontouppgifter: <code>{details.scope}</code>
            </p>
          )}
          <div className="actions">
            <button onClick={() => void decide(false)} disabled={busy}>
              Neka
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void decide(true)}
              disabled={busy}
            >
              Tillåt läsning och backup
            </button>
          </div>
        </>
      ) : (
        !error && <p role="status">Hämtar uppgifter om klienten…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
