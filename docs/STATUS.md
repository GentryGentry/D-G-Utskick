# Status: var vi är (uppdaterad 16 dec 2026)

Läs den här filen först när arbetet återupptas. Den bygger på `BYGGINSTRUKTION.md` (hur), `SLUTPRODUKT.md` (vad kunden vill ha efter mötet med Carl), `ARCHITECTURE.md` och `DECISIONS.md` (alla beslut och öppna frågor).

## Första meddelandet att klistra in när vi fortsätter

> Läs `docs/STATUS.md`, `docs/SLUTPRODUKT.md` och `docs/DECISIONS.md`. Fortsätt där vi slutade. Jag har gjort följande sedan sist: …

## Läget

| Milstolpe | Status |
|---|---|
| 0 Underlag | Klar, godkänd |
| 1 Grund (schema, RLS, TOTP-inloggning, seed, isoleringstest) | Klar, godkänd, **verifierad mot riktigt Supabase** (åtta manuella tester) |
| 2 Adresslista (lägg till/redigera/avaktivera/ta bort, taggar, CSV-import i adminvyn, export, "radera helt") | Klar, **godkänd 23 nov** efter manuella test 1–16 i riktigt Supabase |
| Roller för Alfa + villkor för utskickare (D-031) | **Klar. Migrering 0007 körd i Supabase 2 dec och manuellt testad.** Carl = utskickare, styrelsen = bara titta, D&G = admin |
| "Gör redan nu" från SLUTPRODUKT (datamodell) | **Klar (migrering 0005 och 0006).** |
| 3 Skriv och förhandsgranska | **Klar, manuellt godkänd 2 dec 2026** (migrering 0008, D-032). T8 (villkorsspärr från Skriv utskick) ej testad för hand, täcks av databastester. Inget skickas. |
| Q3 besvarad (c), D-033, migrering 0009 | **Klar, körd i Supabase 2 dec och testad (T10–T11).** Importen kräver intygsreferens, mottagare = aktiva adresser med source form/import. Intygsmall: `docs/INTYG-CARL.md` |
| 4 Skicka och avanmäla | **Klar, manuellt godkänd 6 dec 2026** (tester T12–T21, inga fel i koden). PR A–C och setup-fixen är mergade, migrering 0010–0013 körda i Supabase (D-034–D-036). Inget riktigt mejl skickas (ConsoleProvider, mejl blir filer i `.outbox`). Se "Kända småsaker" nedan. |
| 5 Riktig sändning | **Pågår (12 dec 2026).** Provdeploy på Hostinger klar: appen körs på `https://utskick.danielssongentry.se` (Web Apps, Node 22, `next build --webpack`, `next.config.mjs`). SES-identitet `utskick.danielssongentry.se` skapad i eu-north-1 (sandbox), DNS inlagd, verifiering väntar. Del A byggd (D-037): SesProvider, SNS-webhook, migrering 0014, `supabase/ops/worker-cron.sql`. **14 dec: leveranstest klart i sandbox** (`docs/LEVERANSTEST.md`): SNS, konfigurationsset, IAM, arbetare och webhook fungerar, leverans/studs/klagomål/avanmälan bekräftade, SPF/DKIM/DMARC PASS. Outlook la första mejlet i skräppost (ny domän, uppvärmning behövs). Kvar: uppgradera AWS från Free plan, SES-ansökan (inte inskickad, `docs/SES-ANSOKAN.md`), prod-Supabase, uppvärmningsplan |
| 6 Hårdgöring | Ej påbörjad |
| F1–F5 (SLUTPRODUKT) | **Ej byggda, avsiktligt.** Thomas säger till när. Öppna frågor Q1–Q7 i `DECISIONS.md` |

Tester: 167 enhetstester (`npm test`) och 121 databastester (`npm run test:db`, startar en lokal Postgres 16). Alla passerar. Databastesterna inkluderar mutationstester som försvagar varje policy och vakt och kräver att testsviten blir röd.

**18 dec 2026: AWS nekade SES en andra gång. Brevo är nu huvudspåret; Allen följer `docs/BREVO-SETUP.md`, steg 0 (fråga Brevo om massutskick via transaktions-API) först.** Skript `npm run brevo:webhook` skapar webhooken. **16 dec 2026: Brevo byggd (PR #19 mergad, D-038).** `BrevoProvider`, `/api/webhooks/brevo` och 12 nya enhetstester med falsk Brevo. SES-koden är orörd. AWS nekade SES-produktionsåtkomst 16 dec, omprövning pågår. Inget är testat mot riktiga Brevo ännu, se `docs/LEVERANSTEST-BREVO.md`. Tester: 179 enhetstester och 121 databastester passerar.

## Det som väntar på D&G, i ordning
1. **M5 kräver två saker:** godkänd M4 (klar) och en inskickad SES-ansökan. Gör ansökan parallellt, den tar tid.
2. **Stäm av med Carl:** ska styrelserollen se antalet adresser? Idag ser den ingenting av listan. Inget byggs innan det är avgjort.
3. **Svara på frågorna Q1–Q7** i `DECISIONS.md` (Q3 är besvarad, D-033), framför allt **Q5** (vilken plattform hemsidan ligger på) samt hosting (D-005).
4. Skicka in **SES-ansökan** när D&G är redo (kan göras parallellt, tar tid).
5. Skapa Carls riktiga konto (roll `sender`) först när verktyget går live (D-031).

## Nästa steg för Claude när Thomas har godkänt M2
Milstolpe 3 (skriv och förhandsgranska). **Regel:** brödtexten lagras utan sidfot och avanmälningslänk (D-026). Därefter M4 med de nya statusarna enligt Q2. F1–F5 byggs först när Thomas säger till, i ordningen F1, F2 (efter F1), F4 (före M4), F3, F5.

## Go-live-lista (M5)
- Sågenvägens dagsgräns ska vara **200** (beslut Allen 3 dec). Standard 100 behålls. Sätts per förening: `update public.tenants set daily_send_limit = 200 where slug = '<slug>';`
- **Lettermint, skriftligt svar 21 dec 2026 (Bjorn, supporten):** vår användning är tillåten och broadcast-routen är rätt. Vår egen avanmälningslänk och `List-Unsubscribe` går ut oförändrade. Adresser och all annan maildata behandlas och lagras bara i EU. DPA gäller automatiskt på alla planer, Free inkluderad, från registreringen (https://lettermint.co/dpa); en **signerad kopia är valfri** och görs på Compliance-sidan i instrumentpanelen. Free får användas i drift men är begränsad till 300 mejl per månad: **Starter (10 euro/mån, 10 000 mejl) krävs före första kundutskick.**
- **Lagringstider hos Lettermint (ska in i integritetstexten och Sågenvägen-underlaget):** meddelandeinnehåll och mottagaradresser **28 dagar**, därefter permanent radering (Free, Starter, Growth). Drift- och säkerhetsloggar kan innehålla mottagaradresser (aldrig innehåll) i upp till **14 dagar**. Backuper sparas upp till **14 dagar efter radering**. Adresser som studsat hårt eller klagat ligger kvar i Lettermints **suppression-lista** så att de inte mejlas igen. Detaljer: https://lettermint.co/docs/platform/emails/data-retention. Sammanlagt kan en adress alltså finnas kvar hos Lettermint i längst ca 42 dagar efter sändning (28 + 14), och längre för studsade och klagande adresser.
- Före första kundutskick (kvar): köp Starter, signera DPA (rekommenderas: ger ett dokument att hänvisa till i PUB-avtalet), uppvärmning mot Outlook/Telia, produktions-Supabase.
- Test av avanmälan med riktig mejlleverans, bounce/complaint via SNS och riktig avsändardomän hör till M5.

## Kända småsaker efter M4-testerna (inga fel, kosmetik)
1. Listan "Historik" visar inte "Hoppades över". Ett utskick med 119 mottagare och 118 skickade ser ut att sakna en, förklaringen syns bara på "Visa läge".
2. Den gröna rutan "Utskicket är köat…" ligger kvar på statussidan efter att utskicket skickats, eftersom adressen från köningen laddas om.
3. README:s siffror (114 mottagare) gäller en nyseedad databas. Allens databas gav 119. T13 ska göras så att den andra fliken öppnas **innan** man köar i den första.

## Fakta som är lätta att tappa bort
- **Repo:** `GentryGentry/D-G-Utskick`, gren `claude/vibrant-carson-kku6ib` (ingen `main`). Ändringar går via pull requests.
- **Projektbriefen `CLAUDE.md` har aldrig funnits i repot.** Arkitekturen bygger enbart på byggfilerna (D-001).
- **Stack:** Next.js 16 (`proxy.ts` i stället för `middleware.ts`), Supabase (dev-projektet "D&G Utskick", EU), TypeScript, Vitest. Inga riktiga mejl har skickats; alla adresser är påhittade (`example.com`, `.test`).
- **Alla skrivningar till `subscribers` går via databasfunktioner** (D-017). Alla nya funktioner måste anropa `assert_staff` eller `assert_admin`. Funktioner som lägger till adresser eller skickar ska också anropa `assert_terms` (D-031).
- **Hashar:** `email_hash` = HMAC med nyckel härledd från `SUPPRESSION_HMAC_MASTER_KEY` (D-016). Nyckeln når aldrig databasen.
- **Thomas kör Windows/PowerShell:** `npm.cmd` i stället för `npm`, och miljövariabler sätts med `$env:NAMN='värde'` (enkla citattecken). Nycklar och lösenord klistras aldrig in i chatten.
- **Seed** vägrar köra utan `SEED_I_KNOW_THIS_IS_DEV=yes` och om databasen redan är seedad.
- **Kända luckor:** skärmarna är aldrig körda i en webbläsare mot riktigt Supabase av mig. Ingen hastighetsbegränsning på inloggning än (M6). Accepterad risk i D-016 (påhittad hash).

## Tid
Min uppskattning, inte mätt: M0 2 h, M1 6 h, M2 6 h, datamodellen från mötet 2 h, plus Thomas egna kontroller. Ungefär 16 av 40 timmar förbrukade. Q1–Q7 och F1–F5 är inte inräknade i den ursprungliga budgeten. Det är ett eget beslut för Thomas, se nedan.

## Ärlig kommentar om budgeten
SLUTPRODUKT lägger till F1–F5 på ett projekt som redan var budgeterat precis på taket (40 timmar fram till pilot). Min bedömning av tillägget är ungefär: F1 5 h, F2 4 h (efter juridisk bedömning), F3 4 h, F4 8 h, F5 4 h, totalt cirka 25 timmar. Antingen höjs taket, eller så väljer Thomas vad som ska med i piloten. Mitt förslag är F1 och F4 (kunden ser dem varje dag och F4 ersätter Egrannars anmälan), därefter F5, och skjuta F2 och F3 till efter pilot.
