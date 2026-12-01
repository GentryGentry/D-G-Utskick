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
