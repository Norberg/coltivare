# MCP för Odlingskartan

## Anslut

1. Lägg till `https://pymzmxwikuxsxwlwgmpe.supabase.co/functions/v1/mcp` som en
   fjärrserver med transporten **Streamable HTTP**.
2. Välj **Logga in** i klienten. Logga in med ditt vanliga konto och välj
   **Bara läsa och skapa backup** (förvalt) eller **Läsa och skriva** i
   webbläsaren. Godkänn bara en klient du känner igen och litar på.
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
webbläsaren ingår inte. För att byta läge, återkalla åtkomsten under
**Lagring → Anslutna klienter**, logga ut från servern i klienten och anslut på
nytt. Befintliga anslutningar är skrivskyddade tills du uttryckligen godkänner
skrivåtkomst.

## Redigera med MCP

- `arbetsytestatus` visar skrivbehörighet och aktuell arbetsyteversion. Läs
  versionen **före** de poster du baserar en ändring på och skicka den som
  `expectedVersion`. Vid konflikt: läs om datan och granska ändringen igen.
- `redigera_poster` skapar, uppdaterar och raderar poster i ett atomiskt
  paket: trädgårdar, kartobjekt, rutnät, växtregister, blandade planteringar,
  placeringar och journalhändelser. En flytt eller storleksändring uppdaterar
  `geometry`; vid **fysisk flytt** avslutar du den tidigare placeringen och
  skapar en ny i samma paket. `endDate` är exklusivt. Ange `gardenId` på
  paketet för att logga kartändringen i ångrahistoriken. Relationer till nya
  poster kan anges med förvalda UUID:n i samma paket. Vid radering används
  appens regler för länkade poster.
- `andra_karthistorik` ångrar eller gör om den senaste kartändringen för en
  trädgård (`direction: undo` eller `redo`).
- `aterstall_backup` tar exakt backup-JSON, inte en AI-sammanfattning. En
  trädgårdsexport importeras som kopia; en hel backup återställer även
  ångra/gör om-historiken. I en befintlig arbetsyta krävs `replaceWorkspace: true`.
  Spara först en ny backup och bekräfta att datan får ersättas. Om klienten
  inte kan skicka hela filen, återställ filen via **Lagring** i appen.

Exempel: ställ om bredden på en trädgård med `redigera_poster`:

```json
{
  "expectedVersion": 12,
  "operations": [{ "action": "update", "id": "TRÄDGÅRDENS-ID", "fields": { "width": 15 } }]
}
```

## Driftsättning för projektägaren

GitHub Pages visar inloggning och samtycke. Supabase Auth utfärdar OAuth-token
och Edge Function hanterar MCP. Själva OAuth-tokenen förblir skrivskyddad.
För skrivning verifierar funktionen användaren, validerar ändringen med appens
regler och använder Supabases inbyggda Edge-nyckel mot en separat RPC. RPC:n
kontrollerar skrivsamtycket igen och sparar med samma versionslås som appen.
Skrivsamtycket rensas om kontot eller OAuth-klienten tas bort.

1. Publicera webbbygget via ordinarie GitHub Pages-workflow. Kontrollera att
   `https://norberg.github.io/coltivare/` använder det avsedda Supabase-projektet
   och att vanlig inloggning fortfarande fungerar där. Samtyckessidan laddas
   via `?authorization_id=…` på samma adress, utan server-rewrites.
2. För en ny databas: installera först [Supabase-schemat](supabase.md) och
   [`202610120001_mcp_read_workspace.sql`](../supabase/migrations/202610120001_mcp_read_workspace.sql).
   Lägg sedan in [`202610130001_mcp_oauth.sql`](../supabase/migrations/202610130001_mcp_oauth.sql)
   och [`202610140001_mcp_reader_rls.sql`](../supabase/migrations/202610140001_mcp_reader_rls.sql).
   För skrivstöd krävs även [`202610150001_mcp_edit.sql`](../supabase/migrations/202610150001_mcp_edit.sql)
   och [`202610160001_mcp_approval_receipt.sql`](../supabase/migrations/202610160001_mcp_approval_receipt.sql).
   På ett befintligt projekt: kör skrivmigrationen och driftsätt Edge Function
   innan den uppdaterade samtyckessidan publiceras. Läsning fungerar under
   övergången.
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
   har MCP som avsedd mottagare och rollen `coltivare_mcp_reader`.
   `SUPABASE_SERVICE_ROLE_KEY` används endast servernära vid sparning och
   skickas aldrig till klienten. Om Edge-miljön använder ett internt
   Supabase-värdnamn kan `MCP_PUBLIC_SUPABASE_URL` sättas till den publika bas-URL:en.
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
