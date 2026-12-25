# Beslut och avvikelser

Format: ID, status, beslut, skäl. Ändringar mot `BYGGINSTRUKTION.md` markeras **AVVIKELSE**.

## D-001 Briefen saknas (öppen)
`CLAUDE.md` (projektbriefen) fanns inte i repot när milstolpe 0 påbörjades. Arkitekturen bygger enbart på `BYGGINSTRUKTION.md`.
**Åtgärd:** Thomas lägger in briefen. Jag stämmer av `ARCHITECTURE.md` mot den innan milstolpe 1.

## D-002 Mottagarstatus `sending` och `unknown` — AVVIKELSE
`campaign_recipients.status` utökas med `sending` (reserverad av arbetaren, anrop pågår) och `unknown` (anrop gjordes, utfall oklart).
**Skäl:** SES `SendEmail` har ingen idempotensnyckel. Exakt-en-gång mot en extern tjänst är omöjligt. Vi väljer **högst-en-gång**: raden markeras `sending` i en transaktion *före* anropet. Kraschar arbetaren efteråt går raden aldrig tillbaka till `queued` automatiskt. Efter en tidsgräns blir den `unknown` och visas för D&G, som kan skicka om manuellt. Hellre en saknad mejl som syns i historiken än ett dubblett till en boende.

## D-003 Korrelation av studs via meddelandetagg
Varje SES-sändning får taggen `recipient_id` (UUID för `campaign_recipients`-raden, ingen e-postadress). SNS-händelser mappas via taggen, med `provider_message_id` som reserv.
**Skäl:** Om processen dör mellan SES-svar och DB-uppdatering saknas annars koppling.

## D-004 `email_hash` är HMAC, inte vanlig hash — AVVIKELSE (förtydligande)
`suppressions.email_hash = HMAC-SHA256(normaliserad e-post, tenant-specifik nyckel)`.
**Skäl:** En osaltad SHA-256 av en e-postadress går att slå upp med en ordlista, och är då i praktiken klartext. Hashen är fortfarande en personuppgift (pseudonymiserad). Det ska stå i `PERSONUPPGIFTER.md`.
**Öppen juridisk fråga (Thomas/avtalet):** Vid *radering på begäran* står "hård radering plus rad i suppressions" i konflikt med radering. Förslag: avanmälan, studs och klagomål behåller hashen (berättigat intresse att inte skicka mer). Radering på begäran lagrar hash bara om personen får veta det och godkänner det, annars ingen post. Kräver beslut innan milstolpe 2.

## D-005 Hosting för Next.js (öppen, kräver beslut)
Instruktionen anger databas och sändtjänst i EU men inte var Next.js körs. **Förslag:** Vercel med funktionsregion `arn1` (Stockholm) eller `fra1`, eller egen container i EU. Obs: Vercel är ett amerikanskt bolag, och blir underbiträde i Bilaga 2 oavsett region. Supabase har samma förhållande.
**Alternativ utan US-bolag:** Hetzner/Scaleway-container med Docker. Mer drift för Thomas.

## D-006 Köhanteraren (arbetaren)
Arbetaren är en route handler i Next.js (delad kod, testbar) som anropas av `pg_cron` + `pg_net` varje minut med en delad hemlighet. Den tar högst N rader per anrop med `FOR UPDATE SKIP LOCKED`.
**Skäl:** Ingen extra tjänst. **Risk:** Vercels cron på billigaste plan är för grov, därför pg_cron. Funktionstidsgräns styr N. Verifieras i milstolpe 4.

## D-007 Avanmälan kringgår inte RLS via servicenyckel
Den oautentiserade avanmälningsändpunkten anropar en `SECURITY DEFINER`-funktion i Postgres (`unsubscribe_by_token`) som tar emot redan verifierad payload. Servicenyckeln används bara av arbetaren och SNS-webhooken.
**Skäl:** Minimerar vad en bugg i webblagret kan göra.

## D-008 HMAC-nycklar med versions-id
Avanmälningstoken: `v1.<recipient_id>.<signatur>`, nyckel-id i token. Tokens ska fungera i många år (mejl ligger kvar i inkorgar). Nyckelrotation får aldrig ogiltigförklara gamla länkar utan att gamla nycklar behålls.

## D-009 Supabase-region
Stockholm (`eu-north-1`) om tillgänglig vid projektskapande, annars Frankfurt. Samma region som SES minskar latens men är inget krav.

## D-011 TOTP krävs för alla roller — AVVIKELSE (strängare)
Instruktionen kräver tvåstegsverifiering för `sender`. Vi kräver den för **alla** användare, inklusive `dg_admin`. Ett kapat adminkonto är värre än ett kapat sender-konto. Gäller i tre lager: proxy, `requireFullAuth()` på serversidan, och `private.can_send()` (kräver `aal2` i JWT) som alla sändande funktioner i M4 måste anropa.

## D-012 RLS är testad mot vanlig Postgres 16, inte mot riktiga Supabase
Docker och Supabase CLI saknas i utvecklingsmiljön. Testerna kör migreringarna mot en tillfällig Postgres 16 med en liten förenkling av Supabase (`tests/db/supabase-shim.sql`: rollerna `anon`/`authenticated`/`service_role`, `auth.uid()`, `auth.jwt()`).
**Obevisat tills det körs mot ett riktigt Supabase-projekt:** att migreringarna går igenom där, att `auth.jwt()->>'aal'` är `aal2` efter TOTP, att inloggnings- och MFA-flödet i webbläsaren fungerar. Gör detta i dev-projektet före godkännande av M1 (se checklista i README).

**Uppdatering (verifierat av Thomas mot riktigt Supabase, dev-projekt i EU):** migreringarna går igenom, Security Advisor visar 0 fel och 0 varningar (1 info: `provider_events` saknar policy, avsiktligt), seed gick igenom, och inloggning + TOTP fungerar. Åtta manuella tester godkända, inklusive att alfa-användare bara ser Alfa, beta-användare bara Beta och användare utan förening ingenting. **Ej körda av Thomas:** SQL-kontrollerna av policyantal (21) och anon-rättigheter. Täcks av de automatiska testerna men är inte bekräftade i Supabase.

## D-013 Skrivningar utan WHERE testas särskilt
Mutationstestet visade att ett test med `WHERE id = …` missar för breda DELETE/UPDATE-policyer, eftersom SELECT-policyn då även filtrerar. Isoleringstesten kör därför även `delete from …`/`update … ` helt utan filter och kräver att bara den egna föreningens rader berörs.

## D-014 Kolumnnivå-rättigheter
Användarroller får inte uppdatera `tenant_id`, `id` eller `campaigns.status`; rättigheter är beviljade per kolumn. Statusövergångar för utskick sker i M4 via `SECURITY DEFINER`-funktioner. `provider_events` har inga rättigheter alls för API-rollerna. `audit_log` har en trigger som blockerar UPDATE/DELETE (undantag för tenant-radering i M6).

## D-015 Next.js 16: `proxy.ts` ersätter `middleware.ts`
Används enligt installerad version. Proxyn är bara första försvarslinjen; varje skyddad sida anropar `requireFullAuth()`.

## D-016 Spärrnyckel: huvudnyckel i miljön, adresshash lagras på abonnenten
`subscribers.email_hash` (ny kolumn, unik per förening) och `suppressions.email_hash` är HMAC-SHA256 av den normaliserade adressen med en nyckel som härleds per förening från `SUPPRESSION_HMAC_MASTER_KEY` (miljövariabel, minst 32 tecken). Nyckeln når aldrig databasen. Databasen jämför bara hashar, så att utskickskön i M4 kan utesluta spärrade adresser med ren SQL.
**Medvetet accepterad risk:** hashen beräknas av appen. En inloggad användare i en förening som anropar databasfunktionen direkt med påhittad hash kan lägga till en spärrad adress i *sin egen* förening. Kräver ett avsiktligt angrepp från ett inloggat, TOTP-verifierat konto som redan kan skicka till hela listan. Att stänga luckan kräver hashning i databasen med nyckel i Supabase Vault. Kandidat för M6.
**Driftkrav:** nyckeln måste sparas säkert och får aldrig bytas utan omhashning. Förlust: gamla spärrnoteringar slutar matcha (risk att avregistrerade läggs till igen). Läckage: hasharna kan slås upp mot en adresslista.

## D-017 Alla skrivningar till `subscribers` går via SECURITY DEFINER-funktioner — AVVIKELSE
INSERT, UPDATE och DELETE är indragna för API-rollerna. Funktionerna `add_subscriber`, `update_subscriber`, `set_subscriber_active`, `delete_subscriber`, `import_subscribers`, `import_preview`, `erase_person` och `log_list_export` kontrollerar roll och förening, och är de enda vägarna in.
**Skäl:** med direkt tabellåtkomst kunde en användare med ett API-anrop sätta `unsubscribed` till `active` och därmed bryta mot ett samtycke. Nu kan en användare bara växla `active` ↔ `inactive`. Avregistrerade, studsade och klagomål är låsta. En ny status `inactive` (avaktiverad av användare) lades till. Policyerna för INSERT/UPDATE/DELETE på `subscribers` är borttagna eftersom de inte längre har någon funktion. Samma felmeddelande ges för "finns inte" och "inte din" så att andra föreningars id inte kan sondas.

## D-018 Två sorters radering (beslut: Thomas)
"Ta bort adress" (Carl): hård radering, men en spärrnotering (`reason='deleted'`) sparas så att personen inte läggs till igen av misstag. "Radera helt på begäran" (bara D&G, `erase_person`): tar bort adressen, spärrnoteringen och leverantörshändelser som innehåller adressen. Ingen hash sparas. Auditloggen får bara åtgärdskod, aldrig adress. Kampanjhistorik behålls utan personkoppling.
**Följd att dokumentera i PERSONUPPGIFTER.md (M6):** efter full radering kan adressen läggas till igen, till exempel vid ny import. Föreningen måste föra egen anteckning om vem som begärt radering. Säkerhetskopior innehåller uppgifterna tills de roterats ut.

## D-019 Massimport är bara för D&G — AVVIKELSE från milstolpetexten
Milstolpe 2 listar CSV-import under adresslistan, men "Gränser för användaren Carl" säger att massimport ska ligga i adminvyn. Importen ligger därför under `/admin` (kräver `dg_admin`, kontrolleras i databasen). Carl kan lägga till, redigera, avaktivera och ta bort enskilda adresser samt **exportera** (loggas i auditloggen).

## D-020 CSV-hantering
Importen känner av semikolon, komma och tab, läser både UTF-8 och Windows-1252 (svensk Excel), och rapporterar ogiltiga rader med verkligt radnummer. Exporten använder semikolon och BOM så att svensk Excel öppnar den rätt. Celler som börjar med `=`, `+`, `-`, `@` får ett inledande apostrof (formelinjektion); importen tar bort det igen så att export → import ger samma data. Taggar i filen läggs även till på adresser som redan finns. Importen återaktiverar aldrig någon och ändrar inte befintliga adressers status.

## D-021 Migrering 0004 kräver tom dev-databas
Kolumnen `email_hash` är NOT NULL och kan inte fyllas i efterhand (nyckeln finns inte i databasen). Migreringen avbryter med instruktion om det finns rader. Gäller bara dev-databasen. Kör `truncate public.tenants cascade;` och seeda om.

## D-022 `name` finns redan som `first_name` — AVVIKELSE
SLUTPRODUKT säger "lägg till `name` på `subscribers`". Kolumnen `first_name` (max 100 tecken, inga radbrytningar) finns redan och rymmer ett fullständigt namn. En dubblett skulle ge två fält för samma sak. Jag lade därför **inte** till `name` utan tolkar `first_name` som "namn". `subscription_requests.name` följer specen, och vid godkännande kopieras det till `first_name`.
Vill du hellre byta namn på kolumnen till `name` är det en liten migrering, men den rör M2-funktionerna, CSV-rubrikerna och seed. Jag väntade med det eftersom M2 inte är verifierat än.

## D-023 `subscription_requests.confirmed_at` — TILLÄGG till specen
Kolumnen finns inte i listan men behövs. Utan den skulle `subscribers.confirmed_at` bli tidpunkten då Carl godkände, inte tidpunkten då personen själv klickade på länken, och det är den senare som är beviset på samtycke. En konsistensregel i databasen kräver att `confirmed_at` är satt exakt när statusen inte längre är `pending_confirmation`.

## D-024 `board_viewer` ärver ingenting — skrivrätt kräver nu "staff"
Alla policyer och funktioner frågade "är medlem?". Hade jag bara lagt till rollen hade `board_viewer` därmed fått rätt att skapa och radera utkast, lägga till och ta bort adresser, exportera listan och mer. Nu finns `private.is_staff` (bara `sender` och `dg_admin`):
- **Skrivning och läsning av adresser, taggar, spärrlista och anmälningskö** kräver staff.
- **`board_viewer` får läsa:** föreningens namn, utskick (`campaigns`) och mottagarrader (`campaign_recipients`, utan `opened`). Det räcker för historik och statistik.
- `can_send` kräver staff och TOTP. Funktionerna från M2 anropar `assert_staff`; `assert_member` är borttagen eftersom den inte längre används.
- TOTP krävs även för `board_viewer` (D-011 gäller alla).
- **Följd för F1:** "Visa vilka" visar adress, namn och lägenhet för personer som inte nåtts, men `board_viewer` får inte läsa `subscribers`. F1 måste därför bygga på en databasfunktion som returnerar just de raderna och inget annat.
- Användare och roller skapas av D&G för hand i v1. Det finns ingen inbjudningsfunktion.
Täcks av ett 20-tal nya kontroller i isoleringstestet, och mutationstestet fallerar om `is_staff` eller `assert_staff` försvagas.

## D-025 `opened` kan inte läsas via API
Det är persondata, så `select` på `campaign_recipients` är nu beviljat kolumn för kolumn och `opened` är utelämnad. Varken `select opened`, `select *` eller filtrering på kolumnen fungerar för inloggade användare, oavsett roll. Bara servern (servicenyckel eller databasfunktion) kan skriva och läsa den.
**Var ärlig mot föreningen:** D&G med databasåtkomst (Supabase-konsolen) kan fortfarande se värdet per mottagare. "Aldrig per person i något gränssnitt, API eller export" gäller verktyget, inte oss som drift.

## D-026 Arkivfält
`archive_visible` kan bara vara sant om utskicket är `sent` och har `slug` och `archive_published_at` (konsistensregel i databasen). Användare kan inte skriva fälten alls; en funktion tillkommer med F3. `slug` är unik per förening. **Regel för M3:** `campaigns.html` och `text_body` ska innehålla enbart brödtexten. Sidfot och avanmälningslänk (som är unik per mottagare) läggs på när varje mejl renderas.

## D-027 `subscription_requests`
- Anmälningar som personen inte bekräftat är **dolda även för Carl**. Vem som helst kan skriva in någon annans adress i ett öppet formulär, och dessa adresser ska inte ligga och vänta i hans vy.
- Högst en öppen anmälan per adress och förening (delvis unikt index). Efter avslag går det att anmäla sig igen.
- Bara en SHA-256 av länktoken lagras. Ingen IP-adress, ingen webbläsaruppgift.
- Ingen användare kan skriva i tabellen. Servern och senare databasfunktioner gör det.
- **Gallring (M6):** obekräftade anmälningar raderas efter 48 timmar, avslagna efter 30 dagar.

## D-028 Två migreringar, inte en
SLUTPRODUKT säger "nästa migrering". En ny enumvärde (`board_viewer`) kan inte användas i samma transaktion som skapar det, så det ligger i `0005`. Resten ligger i `0006`. `0006` kräver att `0005` är körd först. `import_subscribers` sätter nu `source = 'import'`, och `add_subscriber` ger `'manual'` (standardvärdet). Det är datakorrekthet, inte en ny funktion.

## D-029 SLUTPRODUKT ersätter delar av BYGGINSTRUKTION (bara för F2)
Hård regel 6 ("Ingen spårning, inga öppningspixlar") och punkten "Öppnings- och klickstatistik" under "Utanför omfånget" i `BYGGINSTRUKTION.md` gäller inte längre för F2, och bara på villkoren i F2. Klickspårning är fortfarande utanför omfånget. Jag har inte ändrat `BYGGINSTRUKTION.md`.

## D-030 Adminsidor väljer aldrig förening åt dig
Manuellt test 11 (23 nov) importerade Alfa-filen till **Beta**, eftersom adminsidorna tyst valde den första föreningen i bokstavsordning ("Brf Provbacken Beta"). Databasen gjorde rätt: Beta har inga spärrar för Alfas boende, så de blev nya aktiva adresser i Beta. Alfa rördes inte. Felet är alltså inte spärrlistan utan att fel förening kunde väljas utan att någon märkte det. I verkligheten skulle det betyda att boende i en förening får utskick från en annan.
Åtgärd (`src/lib/import-guard.ts`): en admin med flera föreningar måste välja förening uttryckligen, föreningens namn står i rubrik och knapp, importen kräver en kryssruta "filen hör till X" som också kontrolleras på servern, och förhandsgranskningen varnar om filens adresser hellre känns igen i en annan förening som admin har. Varningen jämför bara antal, aldrig adresser. `tests/db/import-wrong-tenant.test.ts` låser fast vad databasen gör i båda fallen.

## D-031 Carl blir utskickare, med ett villkor han godkänner (beslut: D&G, 23 nov)
**Roller i Brf Testgården Alfa när verktyget går live:**
- **Carl (ordförande) → `sender` (utskickare).** Ser, lägger till, ändrar, avaktiverar och tar bort adresser i sin egen förening. Sköter senare utskicken.
- **Övriga i styrelsen → `board_viewer`.** Får bara titta (D-024). Om de ska se *antalet* adresser är inte avgjort; D&G stämmer av med Carl. Inget är byggt för det.
- **D&G → `dg_admin`.** Massimport (D-019) och "radera helt" (D-018) stannar hos D&G. Carl skickar filen till D&G i stället för att importera själv, eftersom det var där det gick fel i test 11 (D-030).
- Inget riktigt konto för Carl skapas förrän verktyget går live.

**Varför ett villkor.** När Carl får lägga in adresser själv flyttar ansvaret för *varifrån* adresserna kommer till honom, men det är D&G:s verktyg som skickar. Ett villkor på en mening som han godkänner är billigt och ger D&G ett bevis.

**Hur det fungerar (migrering `0007_sender_terms.sql`):**
- Texten ligger i `sender_terms`, en rad per version. Version 1: *"Jag lägger bara in e-postadresser som den boende själv har lämnat till föreningen för att få föreningens utskick. Jag lägger inte in adresser från andra listor eller register, och inte grannars adresser som de inte själva har lämnat."*
- Godkännandet sparas i `terms_acceptances`: vem (`user_id`), vilken förening, vilken version, när. Plus en rad i `audit_log` (`terms.accepted`, `v1`).
- **Båda tabellerna går inte att ändra eller radera i, inte ens för tabellägaren** (samma spärr som `audit_log`). En ny formulering läggs in som en ny version, aldrig genom att ändra den gamla. Annars går det inte att visa vad någon faktiskt godkände.
- `user_id` har ingen koppling till kontotabellen, med avsikt: beviset ska finnas kvar även om kontot raderas.
- API:t kommer inte åt tabellerna alls. Allt går via `sender_terms_status` och `accept_sender_terms`. Godkännande kräver tvåstegsinloggning och att versionen är den som visades. Ändrades texten medan sidan var öppen räknas klicket inte.
- **Spärren ligger i databasen, inte bara på sidan.** `add_subscriber` och `update_subscriber` vägrar (`terms_not_accepted`) för en utskickare som inte godkänt aktuell version *för just den föreningen*. Avaktivera och ta bort är inte spärrade: de minskar bara vem som får mejl, och en klagande boende ska kunna tas bort direkt.
- I appen skickas en utskickare till `/app/villkor` från adresslistan, redigeringssidan och exporten tills villkoret är godkänt. Om statusen inte går att läsa stoppas hen (stänger, inte öppnar).
- `dg_admin` och `board_viewer` påverkas inte.
- **Ny version:** kör i SQL Editor `insert into public.sender_terms (version, body) values (2, '...');`. Alla utskickare får godkänna igen vid nästa besök.
- **Regel för M4:** sändningsfunktionen ska också anropa `private.assert_terms`.
- **Känd följd:** precis som `audit_log` hindrar spärren att en förening raderas med vanlig `delete`. Hanteras i M6 tillsammans med `audit_log` (`dg.allow_audit_purge`).

Täcks av isoleringstestet (utan godkännande: kan inte lägga till eller ändra; ny version spärrar igen; ingen direkt skrivning; fel version, fel förening, utan tvåsteg och styrelseroll nekas), `tests/db/sender-terms.test.ts` (sparar rätt, går inte att ändra) och `tests/unit/roles.test.ts`. Mutationstestet blir rött om `assert_terms` eller `terms_ok` försvagas.

**Kontrollerat att utskickaren inte når import eller "radera helt":** sidorna och åtgärderna under `/admin` kräver `dg_admin` för just den valda föreningen (`requireAdminTenant`), och databasfunktionerna `import_preview`, `import_subscribers` och `erase_person` anropar `assert_admin`. Båda lagren är testade (isoleringstestet sedan M2, nu också `adminTenantsOf` i enhetstest).

## D-032 Milstolpe 3: skriva och förhandsgranska (inget skickas)
- **Format:** en enkel text (`# rubrik`, `**fet**`, `- lista`, `1. lista`, `[text](https://…)`), inte en visuell redigerare. Skäl: ingen ny beroende, och indata blir aldrig HTML. Allt som skrivs escapas, och bara taggarna `h2 h3 p br ul ol li strong a` kan komma ut, alla skrivna av `src/lib/campaign-render.ts`. Länkar får bara vara http, https eller mailto, utan inloggningsuppgifter. Texten ligger i `campaigns.body_json` som `{format:"text1", source}`.
- **Ingen bild och ingen bilaga** i v1 (länkar går).
- **AVVIKELSE: användare kan inte längre skriva `campaigns.html` och `campaigns.text_body`** (migrering 0008). De kolumnerna är texten som en dag skickas. Annars hade en inloggad användare kunnat lägga godtycklig HTML där via API:t och förbi vår sanering. Utkastet lagrar bara källtexten. Förhandsgranskningen renderas alltid från källtexten på servern. **Regel för M4:** `html` och `text_body` fylls av servern (funktion eller servicenyckel) vid bekräftelsen, med samma renderare, och det som skickas är det som frystes då.
- **Förhandsgranskning:** `<iframe sandbox="" srcDoc>` utan skript, med en CSP-meta som förbjuder allt externt. Länkarna är inaktiva med flit. Mobilvy via `?view=mobile`. Varningar visas för: ogiltig länk, http-länk, länktext som ser ut som en annan adress än målet (nätfiske), tom ämnesrad, tom text, saknad sidfot (`tenants.footer_text` är tom som standard).
- **Sidfot och avregistreringslänk lagras aldrig i utkastet** (D-026). Förhandsgranskningen visar en platshållare, eftersom länken är personlig per mottagare (M4).
- **Villkoret (D-031) gäller utkast också, i databasen:** insert och update på `campaigns` kräver `private.terms_ok`. Att ta bort ett utkast kräver inget. `board_viewer` kan läsa utkast och förhandsgranska men inte ändra, och ser inte antalet mottagare.
- **Antal mottagare:** `public.campaign_audience_count` (staff + villkor). **Antagande för Q3 (ersatt av D-033, 1 dec): bara adresser med status `active`.** Det är det säkraste av de tre alternativen som inte tömmer listan i dag (alla importerade adresser saknar `confirmed_at`, så alternativ (b) ger noll). Avregistrerade, studsade, klagomål och avaktiverade räknas aldrig. Svaret på Q3 ändrar en WHERE-rad i den funktionen, och M4 ska använda samma villkor.
- **Medvetet inte byggt:** testutskick till egen adress (milstolpetexten). Det är ett riktigt mejl och SES-ansökan väntar på svar. Kommer med M5. Ingen "Skicka"-knapp fungerar.
- **Storleksgräns:** 20 000 tecken, kontrollerat både i appen och som villkor i databasen. Ämne högst 200 tecken, en rad.

## D-033 Q3 besvarad: alternativ (c), mottagare = aktiva adresser från anmälan eller intygad import (beslut: Allen, 1 dec 2026)
- **Regel:** en adress får utskick bara om `status = 'active'` **och** `source` är `form` eller `import`. Adresser som Carl lagt till för hand (`manual`) får **inte** utskick. Regeln finns på ett ställe, `public.campaign_audience` (migrering 0009), och M4 ska använda exakt samma villkor.
- **Importen kräver intyg:** `import_subscribers` har en obligatorisk intygsreferens (3–200 tecken, en rad). Utan den vägrar databasen (`attestation_required`). Den gamla funktionen utan referens är borttagen så att den inte går att använda för att hoppa över kravet. Referensen sparas i granskningsloggen (`subscribers.imported`, `attestation=…`), aldrig någon adress. Adminsidan kräver referens och en ruta "styrelsen har intygat skriftligt" (kontrolleras även på servern).
- **Intyget** är en mall i `docs/INTYG-CARL.md`, versionerad i repot. Det underskrivna intyget ligger i D&G:s avtalsmapp och i Notion under Avtal & juridik, inte i repot. Databasen kan inte kontrollera att intyget finns på riktigt, bara att en referens angavs. Det är ett organisatoriskt skydd, inte ett tekniskt.
- **Följd som måste sägas högt:** tills F4 (anmälan via formulär) finns får en adress som Carl skriver in för hand inget utskick. Förhandsgranskningen visar hur många aktiva adresser som lämnas utanför. Vill Allen att handlagda adresser ska räknas (Carls villkor D-031 är redan hans försäkran) är det en rad i `campaign_audience`.
- **Redan importerade adresser** (seed och tester) har `source = 'import'` och räknas, men har ingen intygsreferens bakåt. För riktiga föreningar gäller regeln från och med den första riktiga importen.
- Svarar på det som Q3 rekommenderade, men kryssrutan blev en referens plus ruta, eftersom en ruta utan spårbarhet inte bevisar något i efterhand.

## D-034 Milstolpe 4, del A: köa, pausa och avbryta (databasen)
- **Uppdelning:** M4 byggs i tre PR:ar. A = databasen (migrering 0010 och 0011). B = sändmotor (`EmailProvider`, `ConsoleProvider`, arbetaren) och avanmälan. C = skärmar (bekräftelsesteg, historik, pausa/avbryt). Inget riktigt mejl skickas i M4, det kommer i M5.
- **Statusar (Q2):** mottagare får `skipped` (avanmäld, raderad eller spärrad efter köandet), `rejected` (avvisad av leverantören) och `cancelled` (utskicket avbrutet innan raden skickades). Utskick får `paused`. Ligger i en egen migrering (0010) eftersom Postgres inte kan använda ett nytt enumvärde i samma transaktion som skapar det (som D-028). Kör 0010 före 0011.
- **`queue_campaign(tenant, campaign, förväntat antal)`:** kräver utskickare eller admin, godkänt villkor (`assert_terms`) och tvåstegsinloggning, kontrollerat i databasen. Mottagarna skapas i samma transaktion med samma villkor som `campaign_audience` (aktiv, source form eller import) minus spärrlistan. Användaren anger antalet hen såg i bekräftelsesteget. Har listan ändrats sedan dess (`audience_changed`) köas ingenting. Dubbelklick ger samma utskick, inga nya rader. Tom ämnesrad, tom text eller noll mottagare avvisas.
- **Dagsgräns:** summan av mottagare i utskick som köats senaste 24 timmarna (ej utkast). Ett avbrutet utskick räknar bara det som faktiskt hunnit skickas. Standardgränsen är 100 per förening och dygn (`tenants.daily_send_limit`). Köandet låser föreningens rad så att två utskick inte kan smita under gränsen samtidigt.
- **Innehållet frysas av servern:** `freeze_campaign_content` kan bara anropas med servicenyckeln, bara på ett köat utskick och bara en gång. Servern renderar från den frysta källtexten med samma renderare som förhandsgranskningen (D-032). En användare kan alltså aldrig skriva html eller text som skickas. Arbetaren (del B) måste frysa själv om ett utskick står köat utan innehåll, och skickar inget förrän det är fruset.
- **Pausa, återuppta, avbryta (`set_campaign_state`):** pausa och avbryta kräver bara utskickare eller admin, eftersom de bara minskar vad som skickas (som att avaktivera en adress). Återuppta kräver villkor och tvåstegsinloggning. Avbrutet är slutgiltigt. Vid avbryt blir rader som ingen börjat på `cancelled`, rader som redan är `sending` rörs inte eftersom leverantören kan ha dem.
- **Styrelsevyn** (`board_viewer`) kan inte köa, pausa eller avbryta (testat).
- **Granskningslogg:** `campaign.queued` (med antal), `campaign.frozen`, `campaign.pause`, `campaign.resume`, `campaign.cancel`. Inga adresser.

## D-035 Milstolpe 4, del B: sändmotor och avanmälan (inget riktigt mejl)
- **Migrering 0012** (kör efter 0011): databasfunktioner som bara servicenyckeln kan anropa: `worker_campaigns_to_freeze`, `claim_recipients`, `complete_recipient`, `finish_campaigns`, `unsubscribe_by_recipient`. Inloggade användare, styrelsen och anonyma nekas (testat).
- **Högst en gång (D-002):** en mottagare blir `sending` i samma transaktion som arbetaren får den, *före* något mejl skickas. Dör arbetaren efteråt blir raden `unknown` efter 10 minuter och skickas aldrig om automatiskt. Skickar leverantören ett fel vi inte kan tolka (undantag, tidsgräns) blir det `unknown`. Bara ett uttryckligt nej från leverantören blir `rejected`. Ett sent besked kan ändra `unknown` till ett slutligt läge, men aldrig skriva över ett slutligt läge.
- **Två arbetare samtidigt:** `FOR UPDATE SKIP LOCKED` på mottagarraden. Prövat med sex samtidiga anrop på 40 mottagare: ingen fick samma. Utan SKIP LOCKED blev resultatet också rätt (Postgres omprövar raden), men arbetarna hade fått vänta på varandra, så raden är kvar för genomströmningens skull.
- **Paus och avbryt respekteras:** arbetaren tar en delad lås på utskicksraden, `set_campaign_state` tar ett exklusivt. En paus hinner alltså före nästa omgång. Ett mejl som redan är på väg kan inte tas tillbaka.
- **Inget skickas före frysning:** arbetaren renderar källtexten med `renderBody` och frysar via `freeze_campaign_content` (en gång). `claim_recipients` lämnar inget från ett utskick utan fruset innehåll.
- **Ny kontroll före varje mejl:** är personen inte aktiv eller har hamnat på spärrlistan sedan köandet blir raden `skipped` och inget mejl går. Det finns ändå ett litet fönster mellan kontrollen och leverantörens svar. Det går inte att stänga helt.
- **Mejlets slut:** sidfot från föreningen (escapad), en personlig avanmälningslänk, `List-Unsubscribe` och `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Rubriker med radbrytning avvisas (`assertSafeMail`). Avsändarnamnet rensas från citattecken och vinkelparenteser. Mejlet innehåller inga bilder, skript eller spårning.
- **Avanmälningslänk (D-007, D-008):** `<nyckel-id>.<mottagar-id>.<HMAC>`, utan e-postadress. Nya länkar använder högsta nyckel-id, gamla id:n verifierar fortfarande. Tas ett id bort slutar dess länkar fungera.
- **Avanmälningssidan** `/unsubscribe/<token>`: GET visar bara en sida (länkskannrar får inte avregistrera någon), POST gör jobbet, också som one-click. Svaret är exakt detsamma för giltig och ogiltig länk, och avslöjar aldrig om adressen fanns. Sidan skickar `no-store`, `noindex`, `no-referrer` och en CSP utan skript. Avregistrerad person: status `unsubscribed`, adressen på spärrlistan, alla väntande mejl till personen i alla utskick blir `skipped`. Status `bounced` och `complained` ändras inte. Ingen hastighetsbegränsning än (M6).
- **Arbetaren** `POST /api/worker` kräver `Authorization: Bearer <WORKER_SHARED_SECRET>` (minst 32 tecken, jämförs i konstant tid) och svarar bara med antal. Bara `EMAIL_PROVIDER=console` fungerar (skriver filer till `.outbox` på datorn, adresser maskas i loggen). `ses` och `brevo` vägras tills M5/M6.
- **Nya miljövariabler** (se `.env.example`): `EMAIL_FROM_ADDRESS`, `APP_BASE_URL` (användes inte förut), `UNSUBSCRIBE_HMAC_KEYS`, `WORKER_SHARED_SECRET`.
- **Schemaläggning** av arbetaren (pg_cron eller liknande) görs vid deploy, eftersom den kräver en adress som nås från internet (D-005, D-006). Lokalt anropas arbetaren för hand.

## D-036 Milstolpe 4, del C: skärmar för att köa, följa och stoppa utskick
- **Bekräftelsesteg** (`/app/campaigns/<id>/confirm`): visar förening, ämne, avsändare, svarsadress, antal mottagare (`campaign_audience`, D-033), hur många aktiva som lämnas utanför och dagsgränsen. Utskickaren måste skriva antalet. Tre saker måste stämma: det som skrivits, det som sidan visade (gömt fält) och det databasen räknar just nu (`queue_campaign`, annars `audience_changed`). Sidan har ingen köa-knapp om antalet inte kan läsas, är noll, ämne eller text saknas, eller utskicket är större än dagsgränsen (fail closed). Föreningens namn står i fetstil, eftersom en admin med flera föreningar annars lätt köar i fel (D-030).
- **Läge** (`/app/campaigns/<id>/status`): raderna är mottagarnas status, en rad per status, och sedan summan jämförd med antalet rader som skapades vid köandet (Q2). Går de inte ihop står det med röd text. Inga adresser visas. "Skickade" betyder att mejlet lämnat vårt system. Leveransbesked finns först med riktig sändning (M5). Visas för alla medlemmar, styrelsevyn inkluderad (F1, D-024 döljer bara adresslistan). Knapparna visas bara för utskickare och admin.
- **Pausa och återuppta** direkt. **Avbryt** kräver en ikryssad ruta (kontrolleras på servern) eftersom det är slutgiltigt.
- **Historiklistan** visar Mottagare, Skickade, Väntar och Problem (oklart, studsade, klagomål, avvisade, misslyckade) per utskick. Klarar listan inte att läsa siffrorna visas utskicken ändå, utan siffror.
- **Migrering 0013:** `campaign_recipient_counts(tenant, campaign?)`, antal per status för medlemmar, aldrig adresser eller personer. Samt en rättelse av `claim_recipients`: överhoppade mottagare (avregistrerade sedan köandet) räknades mot batchstorleken, så en batch av bara överhoppade gav noll mejl medan andra väntade. Nu går funktionen vidare tills den delat ut `p_limit` rader eller inget är kvar.
- **Lokala verktyg (bara för utveckling):** `npm run setup:worker-env` (lägger till hemligheter i `.env.local`, ersätter aldrig något), `npm run worker:run` (kör arbetaren tills inget är kvar, bara mot localhost) och `npm run outbox:link` (visar avanmälningslänk och påhittad adress för ett mejl i `.outbox`).
- **Inte byggt (medvetet):** "Visa vilka" (F1), leveransstatus (M5), automatisk schemaläggning av arbetaren (vid deploy), egen skärm för att höja dagsgränsen (D&G gör det i SQL tills vidare).
- **Dagsgräns i dev-databasen:** Alfa 500 och Beta 100 (från seed), inte 100 för båda. Sågenvägen ska ha 200 när föreningen skapas (Allen, 3 dec 2026): `update public.tenants set daily_send_limit = 200 where slug = '<slug>';`
- **Kända luckor:** skärmarna är testade med en låtsasdatabas i enhetstester men inte körda mot riktiga Supabase av mig. Det görs i manuella testerna T12–T21.

## D-037 Milstolpe 5, del A: riktig sändning via SES, och studs/klagomål via SNS (förslag 12 dec 2026, gäller när Allen mergar)
- `SesProvider` (SES v2, eu-north-1, krav på EU-region i koden). En mejlrad får bara status "sent" om SES gav ett MessageId. Förnekade anrop (till exempel MessageRejected) ger "rejected". Allt osäkert (nätverk, timeout) kastas och blir "unknown" som förut, aldrig automatisk omsändning (D-002). Taggen `recipient_id` följer med varje mejl (D-003).
- Webhook `POST /api/webhooks/ses`: SNS-signatur verifieras (certifikatadress måste vara https och sns.<region>.amazonaws.com, signaturversion 1 och 2), `TopicArn` måste vara vårt eget, prenumerationsbekräftelse godtas bara för en signerad Amazon-adress. Fel som SNS ska försöka om ger 5xx, ogiltigt eller förfalskat ger 4xx.
- Migrering 0014 `apply_provider_event` (bara service role): hård studs och klagomål ger mottagarstatus, personstatus, spärrlista och att väntande mejl till personen hoppas över. "Undetermined" studs behandlas som hård. Mjuk studs loggas bara. Idempotent, status går aldrig bakåt. `provider_events` sparar en sanerad nyttolast utan adresser.
- Schemaläggning av arbetaren ligger i `supabase/ops/worker-cron.sql`, inte som migrering, eftersom `pg_cron`/`pg_net` saknas i testdatabasen och hemligheter inte får ligga i repot. Körs för hand en gång per Supabase-projekt.
- Inte klart i del A: leveranstest (`docs/LEVERANSTEST.md`), testutskick till egen adress, avaktivering efter upprepad mjuk studs, SES produktionsansökan.

## D-038 Brevo bakom EmailProvider (förslag 16 dec 2026, uppdaterad 18 dec: nu det spår vi bygger på)
- Bakgrund: AWS nekade SES-produktionsåtkomst 16 dec (omprövning pågår). Reserven enligt D-005/beslutsloggen är Brevo (franskt bolag, EU).
- **Rent tillägg.** `SesProvider`, SNS-webhooken, migrering 0014 och standardvärdet (`console`) är orörda. `EMAIL_PROVIDER=ses` beter sig exakt som före. Den enda ändringen i befintlig kod är en rad i `createProvider` (`brevo`), som tidigare kastade ett fel.
- `BrevoProvider` (`POST https://api.brevo.com/v3/smtp/email`, header `api-key`). Samma löfte som SES (D-002): "sent" bara vid 2xx **och** ett messageId; 4xx (utom 408) = "rejected" (inget gick iväg); allt annat (nätverk, timeout, 5xx, 408, 2xx utan id) kastas och blir "unknown", aldrig omsändning. Brevos messageId (`<id@domän>`) sparas utan vinkelparenteser, både här och i webhooken. Mottagarens `recipient_id` skickas som Brevo-tagg (D-003).
- Webhook `POST /api/webhooks/brevo`: Brevo har **ingen signatur** (HMAC) på webhooks. Vi kräver `Authorization: Bearer <BREVO_WEBHOOK_TOKEN>` (jämförs i konstant tid, minst 24 tecken) och svarar 401 annars. Bearer-token sätts när webhooken skapas via Brevos API. IP-filtrering (Brevos publicerade intervall) görs inte i koden; kan läggas i Hostinger/brandvägg. Ärlig bedömning: en delad hemlighet, inte en signatur. Fångar någon token kan studsar förfalskas, men det kan bara *stänga av* adresser, aldrig skicka eller läsa något.
- Översättning till samma `apply_provider_event` som SES: `delivered`→leverans, `hard_bounce`→hård studs, `soft_bounce`→bara loggad, `spam`→klagomål, `blocked`/`invalid_email`→avvisad. Allt annat ignoreras. Adressen i Brevos nyttolast kastas direkt (regel 3).
- Känd begränsning: `apply_provider_event` skriver `provider='ses'` i `provider_events` för alla händelser. Brevo-händelser märks `provider: "brevo"` i den sparade nyttolasten. Etiketten rättas först om Brevo blir den riktiga leverantören (egen migrering), för att inte röra SES-vägen nu.
- **Overifierat** (kan bara avgöras med ett riktigt Brevo-konto, se `docs/LEVERANSTEST-BREVO.md`): att Brevo släpper igenom `List-Unsubscribe` och `List-Unsubscribe-Post` via `headers` (dokumentationen nämner inga begränsningar men visar inget exempel); att webhookens `message-id` har samma format som svaret vid sändning; att Brevo accepterar mottagare som inte ligger som kontakter; Brevos gränser (gratis 300/dag), eget MAIL FROM/return-path; exakt fältnamn för tidsstämpel. Om headers inte släpps igenom är det en **blockerare** för riktig sändning (avanmälan i ett klick krävs av Gmail/Yahoo för bulk).
- **18 dec:** AWS nekade SES-produktionsåtkomst en andra gång (case 179604918200493, inget skäl, "kan skicka ny ansökan i framtiden"). Brevo är nu huvudspåret, SES ligger kvar som alternativ om en ny ansökan godkänns senare.
- **Risk, avgörs före riktig sändning:** Brevos hjälpsida säger att nyhetsbrev och massutskick ska gå via Campaigns, inte transaktions-API:t. Skriftligt besked från Brevo krävs (`docs/BREVO-SETUP.md`, steg 0). Blir svaret "Campaigns" byggs sändningen om eller leverantören byts.
- Vilken leverantör som körs styrs av `EMAIL_PROVIDER` (`ses` | `brevo` | `console`).

## D-039 Lettermint bakom EmailProvider (förslag 20 dec 2026)
- Bakgrund: AWS nekade SES två gånger, och Brevo svarade 19 dec att föreningsutskick till 100-500 boende ska gå via Campaigns med mottagare som Brevo-kontakter (inte transaktions-API:t). Lettermint (nederländskt bolag, Zwolle) verifierade Allens konto 19-20 dec och svarade att styrelseutskick ska gå via en **broadcast route**, vilket passar vår sändning ett mejl per mottagare med mottagare kvar i vårt system.
- **Rent tillägg.** `LettermintProvider` (`POST https://api.lettermint.co/v1/send`, header `x-lettermint-token`, `route` = broadcast, ett mejl per mottagare), webhook `POST /api/webhooks/lettermint` med signaturkontroll (HMAC-SHA256 över `<t>.<råkropp>`, högst 300 s skillnad, till skillnad från Brevo som saknade signatur) och en rad i `createProvider`. SES, Brevo, migreringar och standardvärdet `console` är orörda.
- Samma löfte till arbetaren som SES och Brevo (D-002): "sent" bara vid 2xx och ett `message_id`; 4xx (utom 408 och 409) = "rejected"; allt annat kastas och blir "unknown", aldrig omsändning. `recipient_id` skickas som metadata och tagg (D-003), aldrig adressen.
- Avanmälan: vi skickar alltid vår egen https `List-Unsubscribe` och vår länk i texten. Enligt Lettermints dokumentation behåller de då vår länk och lägger inte till egen sida. **Overifierat** om även `List-Unsubscribe-Post` behålls: blockerare om inte (docs/LEVERANSTEST-LETTERMINT.md, steg 3). `message.unsubscribed` ignoreras medvetet.
- Översättning till `apply_provider_event`: `message.delivered`, `message.hard_bounced`, `message.soft_bounced` (bara loggad), `message.spam_complaint`, `message.failed` och `message.policy_rejected` (avvisad). Allt annat ignoreras. Adressen i webhooken kastas direkt (regel 3).
- Data: Lettermint säger själva att adresser behandlas och lagras bara i EU. Skriftlig bekräftelse och DPA krävs före avtalstext (Juridik, uppdrag 4). Pris enligt deras sida 19 dec: Free 300 mejl per månad, Starter 10 euro för 10 000 per månad. Verifieras före köp.
- **Uppdatering 21 dec 2026: skriftligt svar från Lettermint** (supporten, Bjorn) bekräftar användningen (broadcast-routen rätt, vår avanmälan oförändrad), EU-lagring av adresser och all maildata, DPA som gäller automatiskt (signerad kopia valfri), Free tillåten i drift men Starter krävs före första kundutskick, samt lagringstider: innehåll och adresser 28 dagar, drift- och säkerhetsloggar upp till 14 dagar, backuper upp till 14 dagar efter radering, studsade och klagande adresser kvar i suppression-listan. Se docs/STATUS.md. Att lagringstiderna är Lettermints egna uppgifter i ett supportsvar, inte avtalstext, bör Juridik notera.
- Leveransen är provad mot ett riktigt Lettermint-konto (docs/LEVERANSTEST-LETTERMINT.md). Inget datum utlovas till Sågenvägen.

## Öppna frågor till Thomas (kräver svar innan respektive funktion byggs)
**Q1. Gallring efter 90 dagar mot historiken.** F2 säger att mottagarrader gallras efter 90 dagar och att summorna sparas. Men F1 ("Visa vilka") och historiken i M4 bygger på mottagarraderna. Vi behöver sparade summor per utskick *innan* gallringen körs (en `campaign_stats`-tabell eller kolumner på `campaigns`), annars försvinner "nådde X av Y" för gamla utskick. Det finns inte i listan "Gör redan nu", så jag har inte byggt det. Föreslår att det byggs med F1. Bekräfta också att "Visa vilka" bara behöver fungera de första 90 dagarna.

**Q2. F1: att siffrorna går ihop.** Dagens statusar (`queued`, `sending`, `sent`, `delivered`, `bounced`, `complained`, `failed`, `unknown`) räcker inte för "exakt en status". Det saknas `rejected` (avvisad av SES) och `skipped` (inte skickad på grund av avanmälan). Dessutom: *"Y" måste definieras som antalet rader som skapades när utskicket köades*, och personer som avregistrerat sig i mellantiden måste ha en rad med status `skipped`, annars går summan aldrig ihop. Sist: SES skickar inte alltid en slutlig händelse. Ett utskick som är `sent` utan leveransbesked efter ett par timmar måste visas som "oklart", inte som levererat eller misslyckat. Det är sannolikt det som förklarar Egrannars 164 + 5 av 176 (sju oförklarade). Lägger in statusarna i M4.

**Q3 BESVARAD 1 dec 2026: alternativ (c), se D-033.** "Bara de som själva lagt in sin e-postadress får utskick".** M2 tillåter CSV-import (D&G) och manuell tilläggning (Carl). De adresserna har inte gått genom den nya dubbla bekräftelsen. Vad ska gälla vid utskick: (a) alla aktiva, som nu; (b) bara `confirmed_at is not null`; (c) aktiva med `source='form'` eller `source='import'` (importen är då en försäkran från Carl om att adresserna kommer från Egrannars egen anmälan)? Jag rekommenderar (c) och att importen kräver en kryssruta "Jag intygar att personerna själva har anmält sin adress". Svaret styr M4.

**Q4. F2 juridik.** Föreningens skriftliga godkännande är inte mottagarnas samtycke. En öppningspixel läser av mottagarens utrustning, och en jurist bör bedöma den svenska tolkningen av ePrivacy (LEK) innan funktionen slås på hos en förening. Dessutom behövs en inställning per förening (`open_tracking_enabled` och ett godkännandedatum) som inte finns i listan "Gör redan nu". Jag bygger den med F2. Siffran visas som uppskattning, och jag föreslår att den helst visas som "minst X" (bilder blockeras ofta, Apple Mail laddar i förväg), annars blir den ibland för hög och ibland för låg.

**Q5. F3 arkiv: vilken lösning?** Min lutning: **server till server med en skrivskyddad nyckel per förening**, där nyckeln bara kan hämta arkivet. Fördelar: hemsidan är alltid aktuell, ett utskick kan tas bort ur arkivet direkt, och inga adresser exponeras. Nackdel: hemsidans plattform måste kunna köra egen serverkod. Alternativet, att vi genererar en statisk sida, fungerar på vilken hemsida som helst men kräver att vi eller Thomas lägger in sidan vid varje nytt utskick. **Vilken plattform ligger hemsidan på?** Svaret avgör.

**Q6. F4 anmälan.** (a) En person som avregistrerat sig och sedan anmäler sig igen med bekräftad länk: ska det vara tillåtet? Min rekommendation: ja för `unsubscribed` och `deleted` efter dubbel bekräftelse och Carls godkännande, aldrig för `bounced` eller `complained`. Idag blockerar spärrlistan. (b) Hastighetsbegränsning per IP utan att lagra IP-adress kräver en kortlivad lagring (minne eller Redis) som beror på valet av hosting (D-005). (c) Bekräftelsemejlet är det första riktiga mejlet systemet skickar. Det hamnar före M4 och kräver `EmailProvider` och SES-ansökan i förväg.

**Q7. F5 lägenhetsnummer.** Fritext går att skriva fel ("1001", "lgh 1001", "1 001"). Vi normaliserar blanksteg och versaler, men inte format. Föreslår att Carl lägger in föreningens lägenhetslista (en rad per lägenhet) och att formulär och verktyg bara godtar nummer ur listan. Annars blir adresser omöjliga att rensa vid flytt, och det är hela poängen med F5.

## D-010 Tidsbudget: 40 timmar är snålt — se ARCHITECTURE.md §8
