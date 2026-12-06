# D&G Utskick

Utskickstjänst för bostadsrättsföreningar. Se `docs/BYGGINSTRUKTION.md` (hur), `docs/ARCHITECTURE.md` (design) och `docs/DECISIONS.md` (beslut).

Status: se `docs/STATUS.md`.

## Kommandon
```bash
npm install
npm test            # enhetstester (ingen databas behövs)
npm run test:db     # startar en tillfällig lokal Postgres 16, kör migreringar, seed, RLS-test och mutationstest
npm run typecheck
npm run build
```

## Kontroll mot riktigt Supabase (görs av Thomas i ett DEV-projekt, EU-region)
1. Skapa dev-projekt. Kör `supabase/migrations/0001_schema.sql` och `0002_rls.sql` i SQL-editorn (eller `supabase db push`). Båda ska gå igenom utan fel.
2. Aktivera TOTP under Authentication → Multi-Factor.
3. Kopiera `.env.example` till `.env.local` och fyll i URL och nycklar.
4. `SEED_I_KNOW_THIS_IS_DEV=yes SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… DATABASE_URL=… npm run seed`
5. `npm run dev`, logga in som `sender-alfa@example.com` (lösenord i `.seed-credentials.local.json`), ställ in TOTP, kontrollera att bara "Brf Testgården Alfa" syns.
6. Logga in som `sender-ingen@example.com`: ska se "inte kopplat till någon förening".

## Milstolpe 2: kontroll mot Supabase
1. `git pull` och `npm.cmd install`.
2. Skapa huvudnyckeln och spara den i lösenordshanteraren: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Lägg den som `SUPPRESSION_HMAC_MASTER_KEY=` i `.env.local`.
3. SQL Editor, en fråga i taget och i den här ordningen: `truncate public.tenants cascade;` (hoppa över om databasen är tom), sedan innehållet i `0003_inactive_status.sql`, `0004_subscriber_management.sql` (D-021), `0005_board_viewer_role.sql` och `0006_slutprodukt_datamodel.sql`. Alla fyra ska ge "Success".
4. Seeda om (samma `$env:`-rader som förra gången, plus `$env:SUPPRESSION_HMAC_MASTER_KEY='…'` med **samma** värde som i `.env.local`). Seed städar själv bort de gamla testanvändarna och skapar nu fem (inklusive `board-alfa@example.com`, styrelsemedlem utan skrivrätt).
5. `npm.cmd run dev` och följ testlistan som Claude ger.

## Villkor för utskickare (D-031): kontroll mot Supabase
1. `git pull` och `npm.cmd install` i `Dokument\D-G-Utskick`.
2. Supabase → SQL Editor → New query. Klistra in hela innehållet i `Dokument\D-G-Utskick\supabase\migrations\0007_sender_terms.sql` och tryck Run. Ska ge "Success. No rows returned". Ingen omseedning behövs.
3. `npm.cmd run dev`, logga in som `sender-alfa@example.com`, välj Brf Testgården Alfa, klicka Adresslista: villkoret ska visas. Godkänn, listan ska fungera som förut. Logga in som admin: inget villkor.

## Milstolpe 3: skriva och förhandsgranska utskick (D-032, D-033): kontroll mot Supabase
Inget mejl skickas. Allt sker i mappen `D-G-Utskick` på din Mac.
1. Öppna Terminal, skriv `cd ~/Documents/D-G-Utskick` (eller där mappen ligger), sedan `git pull` och `npm install`.
2. Supabase → SQL Editor → New query. Förutsättning: `0005`, `0006` och `0007` är redan körda. Klistra in hela `supabase/migrations/0008_campaign_drafts.sql` och tryck Run. Ska ge "Success. No rows returned". Ingen omseedning behövs.
3. `npm run dev` och öppna http://localhost:3000.
4. Testlista (förening i parentes):
   - **T1 (Alfa)** Logga in som `sender-alfa@example.com`, välj Brf Testgården Alfa → "Skriv utskick" → "Nytt utskick". Skriv ett ämne och en text med en rubrik (`# Hej`), fet stil, en lista och en länk. Tryck "Spara och förhandsgranska". Du ska se utskicket i mejlstil, sidfoten och antal aktiva adresser.
   - **T2** Tryck "Mobilvy": samma utskick, smalt. Öppna "Textversion": ren text utan tecken som `**`.
   - **T3** Skriv `<script>alert(1)</script>` i texten och förhandsgranska: du ska se texten som den är, ingen ruta ska poppa upp.
   - **T4** Skriv `[www.nordea.se](https://exempel.test)`: en röd varning om nätfiske ska visas.
   - **T5** Tom ämnesrad: varning "Ämnesraden är tom". Sidfoten i testdatan är "Du får detta mejl som boende i föreningen." och ska synas längst ner.
   - **T6 (Beta)** Byt till Brf Provbacken Beta: Alfas utskick ska inte synas.
   - **T7** Logga in som `board-alfa@example.com`: "Utskick (utkast)" visar listan och förhandsgranskning, men ingen "Nytt utskick" och inget antal mottagare.
   - **T8** Utskickare som inte godkänt villkoret (se D-031) skickas till villkorssidan även härifrån.
   - **T9** "Ta bort utkastet" tar bort det.

### Tillägg efter Q3 (D-033): migrering 0009
- Kör även `supabase/migrations/0009_audience_and_import_attestation.sql` i SQL Editor (efter 0008).
- **T10 (Alfa)** Logga in som `admin@dg.example.org`, välj Brf Testgården Alfa, gå till Importera: du ska se en röd text om intyg, ett fält "Intygets referens" och en ruta om att styrelsen intygat. Importen ska gå att köra först när båda är ifyllda.
- **T11 (Alfa)** Som `sender-alfa@example.com`, förhandsgranska ett utkast: texten ska säga hur många som nås, och hur många aktiva adresser som lämnas utanför. Lägg till en adress för hand och förhandsgranska igen: "lämnas utanför" ska ha gått upp med 1 och "skulle nå" vara oförändrat.

## Milstolpe 4: köa, skicka (testläge) och avanmäla (D-034, D-035, D-036): kontroll mot Supabase
**Inget riktigt mejl skickas.** Mejlen blir filer i mappen `.outbox` i projektmappen. Kommandona nedan är för Windows (PowerShell, `npm.cmd`, mappen `Documents\D-G-Utskick`). På Mac: `npm` i stället för `npm.cmd`.
Förutsättning: migreringarna `0010`, `0011` och `0012` är redan körda i Supabase.

### Förberedelser (görs en gång)
1. **Migrering 0013.** Öppna PowerShell. `cd $HOME\Documents\D-G-Utskick`, `git pull`, `npm.cmd install`. Kopiera filen: `Get-Content supabase\migrations\0013_campaign_counts.sql -Raw | Set-Clipboard`. Supabase → SQL Editor → New query → Ctrl+V → Run. Ska ge "Success. No rows returned".
2. **Servicenyckeln.** Arbetaren behöver `SUPABASE_SERVICE_ROLE_KEY` i filen `.env.local` (i projektmappen). Finns raden redan: hoppa över. Annars: Supabase → Project Settings → API Keys, kopiera nyckeln som heter `service_role` (eller "secret"). Öppna `.env.local` i Anteckningar, lägg en ny rad `SUPABASE_SERVICE_ROLE_KEY=` direkt följd av nyckeln, spara. **Klistra aldrig nyckeln i chatten.**
3. **Resten av raderna.** I PowerShell: `npm.cmd run setup:worker-env`. Skriptet lägger till slumpade hemligheter och adresser som behövs, ändrar aldrig något som redan finns och skriver aldrig ut hemligheter. Står det "SAKNAS" fortfarande, lägg till de raderna enligt steg 2.
4. **Starta appen.** Fönster 1: `npm.cmd run dev` (lämna det öppet; kördes det redan, stoppa med Ctrl+C och starta om). Öppna ett **andra** PowerShell-fönster för kommandona nedan (`cd $HOME\Documents\D-G-Utskick`).

Antal i testerna gäller en nyseedad databas: Alfa har **114 mottagare** och **3 aktiva adresser som lämnas utanför** (lagda för hand), dagsgräns **500**. Beta har 34 mottagare och dagsgräns 100. Har du importerat eller lagt till adresser sedan seeden kan siffrorna vara annorlunda. Det viktiga är att siffran på bekräftelsesidan är samma som "Skulle nå" i förhandsgranskningen.

### Testlista
- **T12 (Alfa, `sender-alfa@example.com`) köa och skicka.**
  1. Logga in (med TOTP), välj Brf Testgården Alfa, "Skriv utskick" → "Nytt utskick". Ämne `Test M4 A`, text `# Hej` + tom rad + `Detta är utskick A.` → "Spara och förhandsgranska".
  2. Tryck "Gå vidare och köa utskicket". Bekräftelsesidan ska visa **Förening: Brf Testgården Alfa**, ämnet, avsändare, svarsadress, **Antal mottagare 114**, "3 aktiva adresser får inget utskick", dagsgräns 500.
  3. Skriv `114` i rutan, tryck "Köa utskicket". Du kommer till en sida med läget **I kö**, "Väntar i kö 114", Summa 114 och texten "Siffrorna går ihop".
  4. PowerShell-fönster 2: `npm.cmd run worker:run`. Sista raden ska säga "skickade 114 … utskick som blev klara 1".
  5. Ladda om sidan: Läge **Skickat**, "Skickade 114", Summa 114, "Siffrorna går ihop". I listan "Utskick": raden har Mottagare 114, Skickade 114, Väntar 0, Problem 0.
  6. Öppna mappen `.outbox` (Utforskaren, `Documents\D-G-Utskick\.outbox`): 228 filer (114 `.json` och 114 `.html`). Dubbelklicka en `.html`: din text, sidfoten "Du får detta mejl som boende i föreningen." och länken "Avregistrera dig från utskick".
- **T13 (Alfa) dubbelklick.** Nytt utskick `Test M4 B` med valfri text → förhandsgranska → "Gå vidare". **Gör nu den andra fliken innan du köar något:** kopiera adressen i webbläsarens adressfält och öppna den i en ny flik (Ctrl+T, Ctrl+V, Enter): nu visar två flikar samma bekräftelsesida. Flik 1: skriv 114, "Köa utskicket" → läge I kö. Flik 2: skriv 114, "Köa utskicket". Förväntat: status-sidan med "Utskicket var redan köat. Ingenting köades en gång till." I listan "Utskick" finns **bara ett** `Test M4 B`, Mottagare 114. Kör **inte** arbetaren.
- **T15 (Alfa) pausa, återuppta, avbryt** på utskick B. Öppna B (Visa läge). "Pausa utskicket" → läge **Pausat**. `npm.cmd run worker:run` ska säga "hämtade 0, skickade 0". "Återuppta utskicket" → I kö. Öppna "Avbryt utskicket", tryck den röda knappen **utan** att kryssa: felet "Kryssa i rutan…" och inget ändras. Kryssa i rutan, tryck igen: läge **Avbrutet**, "Avbrutna 114", Summa 114. `npm.cmd run worker:run` igen: skickade 0 (`.outbox` får inga fler filer).
- **T14 (Alfa) listan ändras.** Nytt utskick `Test M4 C` → förhandsgranska → "Gå vidare". Låt sidan stå öppen (visar 114). Ny flik: Adresslista, sök `boende050@alfa.example.com`, tryck "Avaktivera". Tillbaka i första fliken: skriv 114, "Köa utskicket" → felet **"Listan har ändrats sedan du såg antalet mottagare. Ingenting köades."** I "Utskick" är C kvar som Utkast. Ladda om bekräftelsesidan: nu 113. **Tryck "Aktivera"** på adressen i adresslistan igen så att det blir 114.
- **T16 (Alfa) avregistrering under pågående utskick.**
  1. Nytt utskick `Test M4 D` → köa 114 enligt T12 punkt 1–3. **Kör inte arbetaren än.**
  2. PowerShell: `npm.cmd run outbox:link`. Den visar en påhittad adress och en avanmälningslänk (börjar med `http://localhost:3000/unsubscribe/`). Anteckna adressen och kopiera hela länken.
  3. Öppna länken i en ny flik: sidan "Avregistrera dig från utskick" med en knapp. Tryck "Avregistrera mig": "Klart. Om länken var giltig får du inga fler utskick."
  4. Öppna D:s läge (Utskick → Visa läge, ladda om): "Väntar i kö 113", **"Hoppades över 1"**, Summa 114, "Siffrorna går ihop".
  5. `npm.cmd run worker:run`, ladda om: "Skickade 113", "Hoppades över 1", Summa 114. I `.outbox` finns nu 227 `.json`-filer totalt (114 från A + 113 från D).
  6. Adresslistan, sök den antecknade adressen: status **Avregistrerad**, och den går inte att aktivera igen.
- **T17 (Beta, `sender-beta@example.com`) ser inte Alfa.** Kopiera först (som sender-alfa) adressen till D:s lägessida. Logga ut, logga in som `sender-beta@example.com` (godkänn villkoret om det visas), välj Brf Provbacken Beta → "Skriv utskick": inga `Test M4`-utskick syns. Klistra in den kopierade adressen: sidan ska inte hittas (404).
- **T18 (Alfa, `board-alfa@example.com`).** "Historik" visar listan med siffror och "Visa läge" visar tabellen, men det finns **inga** knappar för att köa, pausa, återuppta eller avbryta, och ingen "Nytt utskick".
- **T19 (Alfa) dagsgräns.** Supabase → SQL Editor → New query: `update public.tenants set daily_send_limit = 2 where slug = 'alfa';` Run. Som sender-alfa: öppna utkastet C → förhandsgranska → "Gå vidare": en röd ruta om att utskicket är större än dagsgränsen och **ingen** köa-knapp. **Sätt tillbaka:** `update public.tenants set daily_send_limit = 500 where slug = 'alfa';` Run. Ladda om bekräftelsesidan: knappen är tillbaka. (Databasens egen gräns är testad automatiskt.)
- **T20 (admin, `admin@dg.example.org`).** Logga in, välj **Brf Provbacken Beta** på startsidan, skapa utskick `Test M4 E`. Bekräftelsesidan ska visa **Förening: Brf Provbacken Beta**, 34 mottagare, dagsgräns 100. Skriv 34, köa, `npm.cmd run worker:run`: Skickade 34, Summa 34. (Är Beta ändrat så att mottagarna är fler än 100 blockeras utskicket med rätta, kör då samma sak i Alfa.)
- **T21 (ogiltig länk).** Öppna `http://localhost:3000/unsubscribe/abc`, tryck "Avregistrera mig". Samma "Klart…" som en riktig länk, och ingen i Adresslistan har ändrats.

Städa efteråt (valfritt): `Remove-Item -Recurse .outbox` i PowerShell tar bort alla testmejl.
