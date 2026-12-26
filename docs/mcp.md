# Skrivskyddad MCP för Odlingskartan

## Anslut

1. Lägg till `https://pymzmxwikuxsxwlwgmpe.supabase.co/functions/v1/mcp` som en
   fjärrserver med transporten **Streamable HTTP**.
2. Välj **Logga in** i klienten. Logga in med ditt vanliga konto och välj
   **Tillåt läsning och backup** i webbläsaren om du känner igen klienten.
3. Gå tillbaka till klienten. Prova `lista_poster` med `kind: garden`.

Med Pi:

```sh
pi mcp add odlingskartan --url https://pymzmxwikuxsxwlwgmpe.supabase.co/functions/v1/mcp
pi mcp login odlingskartan
pi mcp list
```

Använde du den äldre tokenkonfigurationen? Kör `pi mcp remove odlingskartan`
innan du lägger till servern på nytt. Inga hemligheter ska anges. Kör `/reload`
om Pi redan är öppet.

`skapa_backup` returnerar en återställningsbar JSON med hela molnarbetsytan,
inklusive ångra/gör om-historiken. Välj **Lagring → Säkerhetskopiera allt** i
molnläget om du vill spara hela backupen till disk utan risk att en klient
kapar den. Den kan återställas under **Lagring**. Data som bara finns lokalt i
webbläsaren ingår inte. Återkalla åtkomst under **Lagring → Anslutna klienter**.

## Driftsättning för projektägaren

GitHub Pages visar inloggning och samtycke. Supabase Auth utfärdar OAuth-token
och Edge Function hanterar MCP. OAuth-rollen har bara läsbehörighet till
användarens odlingsdata; den kan inte anropa appens sparfunktion.

1. Publicera webbbygget via ordinarie GitHub Pages-workflow. Kontrollera att
   `https://norberg.github.io/coltivare/` använder det avsedda Supabase-projektet
   och att vanlig inloggning fortfarande fungerar där. Samtyckessidan laddas
   via `?authorization_id=…` på samma adress, utan server-rewrites.
2. För en ny databas: installera först [Supabase-schemat](supabase.md) och
   [`202610120001_mcp_read_workspace.sql`](../supabase/migrations/202610120001_mcp_read_workspace.sql).
   Lägg sedan in [`202610130001_mcp_oauth.sql`](../supabase/migrations/202610130001_mcp_oauth.sql)
   och [`202610140001_mcp_reader_rls.sql`](../supabase/migrations/202610140001_mcp_reader_rls.sql).
   I projekt som kör den äldre MCP-funktionen slutar den gamla manuella
   tokenanslutningen fungera vid det här steget. Webbappens ordinarie
   sessioner behåller sina behörigheter.
3. Under **Authentication → Hooks**, välj Postgres-funktionen
   `public.coltivare_mcp_access_token` som **Custom Access Token**-hook. Om
   projektet redan använder en hook, kombinera den med den nya logiken i stället
   för att ersätta den. Kontrollera en vanlig inloggning igen.
4. Driftsätt Edge Function (CLI 3.8.0):

   ```sh
   npx --yes supabase@3.8.0 functions deploy mcp --remote=PROJECT_REF --no-verify-jwt --use-api
   ```

   Funktionen annonserar OAuth-metadata på `/functions/v1/mcp/oauth-protected-resource`
   och verifierar token mot Supabase Auth. Den kontrollerar också att token
   har MCP som avsedd mottagare och rollen `coltivare_mcp_reader`. Ingen
   service-nyckel används. Om Edge-miljön använder ett internt Supabase-värdnamn
   kan `MCP_PUBLIC_SUPABASE_URL` sättas till projektets publika bas-URL.
5. **Först efter att hooken är aktiv**: slå på OAuth 2.1 och dynamisk
   klientregistrering under **Authentication → OAuth Server**. Behåll
   **Site URL** `https://norberg.github.io/coltivare/` och sätt
   **Authorization Path** till `/`. Se till att OAuth använder samma
   projektdomän som MCP. Klienter som begär OIDC-scope `openid` kräver
   asymmetriska signeringsnycklar; rotera inte nycklar utan separat plan.
6. Testa från Pi med konto A och B. Kontrollera att inloggning, nekad åtkomst,
   listning, komplett backup, tokenförnyelse och återkallelse fungerar.
   Kontrollera att en OAuth-token inte kan anropa `coltivare_save_workspace`
   eller den provisionerande `coltivare_read_workspace`. Om något inte fungerar,
   stäng av OAuth-servern medan du felsöker; ta inte bort skrivskyddet.

Om projektet är delat med andra appar, granska även deras `PUBLIC`-grants
innan du aktiverar OAuth. Den nya rollen är till för Odlingskartans MCP och
ärver inte rollen `authenticated`.
