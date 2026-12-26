import { useEffect, useRef, useState } from "react";
import type {
  OAuthAuthorizationDetails,
  SupabaseClient,
} from "@supabase/supabase-js";

function isEmbeddedInFrame() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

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
  const embedded = isEmbeddedInFrame();
  const pending = useRef<
    ReturnType<typeof client.auth.oauth.getAuthorizationDetails> | undefined
  >(undefined);
  const [details, setDetails] = useState<OAuthAuthorizationDetails>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [allowWrite, setAllowWrite] = useState(false);

  useEffect(() => {
    if (embedded) return;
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
  }, [client, authorizationId, embedded]);

  async function decide(allow: boolean) {
    if (embedded) return;
    setBusy(true);
    setError("");
    try {
      if (allow) {
        const { error } = await client.rpc("coltivare_mcp_choose_access", {
          request_id: authorizationId,
          allow_write: allowWrite,
        });
        if (error) throw error;
      }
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

  if (embedded) {
    return (
      <main className="page cloud-login">
        <h1>Godkänn MCP-anslutning</h1>
        <p role="alert">
          Godkännande kan inte visas i en inbäddad ram. Öppna länken direkt i
          ett eget webbläsarfönster.
        </p>
      </main>
    );
  }

  return (
    <main className="page cloud-login">
      <h1>Godkänn MCP-anslutning</h1>
      {details ? (
        <>
          <p>
            <strong>{details.client.name || "En MCP-klient"}</strong> vill läsa
            och säkerhetskopiera din molnarbetsyta. Du väljer om den också får
            göra ändringar.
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
          <fieldset disabled={busy}>
            <legend>Behörighet</legend>
            <label className="field">
              <input
                type="radio"
                name="mcp-access"
                checked={!allowWrite}
                onChange={() => setAllowWrite(false)}
              />{" "}
              Bara läsa och skapa backup (rekommenderas)
            </label>
            <label className="field">
              <input
                type="radio"
                name="mcp-access"
                checked={allowWrite}
                onChange={() => setAllowWrite(true)}
              />{" "}
              Läsa och skriva
            </label>
            {allowWrite && (
              <p>
                Klienten kan ändra, radera och ersätta hela molnarbetsytan. Välj
                detta bara om du vill ge den behörigheten.
              </p>
            )}
          </fieldset>
          <div className="actions">
            <button onClick={() => void decide(false)} disabled={busy}>
              Neka
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void decide(true)}
              disabled={busy}
            >
              {allowWrite
                ? "Tillåt läsning och skrivning"
                : "Tillåt läsning och backup"}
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
