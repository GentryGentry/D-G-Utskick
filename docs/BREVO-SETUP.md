# Brevo: vad Allen gör i kontot (steg för steg)

Läge 18 dec 2026: AWS nekade SES-produktionsåtkomst en andra gång. Brevo är nu det spår vi bygger på. Koden är klar (D-038), men **ingenting är provat mot ett riktigt Brevo-konto**. Hemligheter (API-nyckel, token) skrivs bara i Hostinger hPanel och i `.env.local`, aldrig i chatten, aldrig i repot.

## Steg 0, gör före allt annat: fråga Brevo om reglerna (kritiskt)
Brevos egen hjälpsida säger att transaktionsmejl "inte ska innehålla marknadsföring" och att **nyhetsbrev och massutskick ska gå via Brevo Campaigns**, inte via transaktions-API:t som vår kod använder. Ett föreningsutskick från styrelsen till boende är informationsmejl, men det är inte säkert att Brevo ser det så. Går vi ändå fram kan kontot stängas när första utskicket går ut.

Skicka detta till Brevos support (på engelska, via Help i kontot) **innan** du betalar eller lägger in något riktigt:

> We run a small SaaS for Swedish housing associations (bostadsrättsföreningar). The board sends informational notices (meetings, maintenance, rules) to residents who registered their own address in the association's own sign-up. Volume is 100-500 recipients per send, 4-5 sends per month per association. We send through the transactional API (POST /v3/smtp/email), one message per recipient, with our own List-Unsubscribe and List-Unsubscribe-Post headers and our own unsubscribe link, and we keep our own suppression list. Is this use allowed on the transactional API, or must we use Campaigns? If Campaigns is required, can recipients stay in our own system rather than being uploaded as Brevo contacts?

Svaret avgör spåret. Be om svaret skriftligt och spara det. Säger Brevo "Campaigns" får vi bygga om sändningen eller välja en annan leverantör (Postmark med bulkström, Scaleway TEM, Mailgun EU, enligt jämförelsen 16 dec). Det är bättre att veta det nu än efter att Sågenvägen fått löften.

## Steg 1, konto
1. Skapa konto på brevo.com. Använd samma verkliga företagsuppgifter som i AWS-ansökan (Thomas Hocker enskild firma, riktiga adresser). Hitta inte på något. Nya konton granskas manuellt hos Brevo och kan nekas, precis som hos AWS. Blir du nekad: spara svaret och berätta, det påverkar valet av leverantör.
2. Välj gratisplanen till en början. Kontrollera gränsen på Brevos prissida innan du betalar (jämförelsen 16 dec sade 300 mejl/dag, ska verifieras). Alfa har gränsen 500/dygn i appen, så gratisnivån räcker inte för Alfa.

## Steg 2, domänen utskick.danielssongentry.se
1. I Brevo: kontomenyn uppe till höger, **Settings**, **Senders, Domains, IPs**, fliken **Domains**, **Add a domain**. Skriv `utskick.danielssongentry.se`. Välj manuell autentisering.
2. Brevo visar 3 eller 4 poster: en **Brevo code** (TXT), **DKIM** (två CNAME eller en TXT) och **DMARC** (TXT). Kopiera exakt det Brevo visar, inget annat.
3. Lägg in dem i Hostinger hPanel: **Domäner**, danielssongentry.se, **DNS / Namnservrar**, hantera DNS-poster. Namnen skrivs som Brevo visar dem, och Hostinger lägger själv till domänen.
4. **Viktigt, DMARC:** det finns redan en DMARC-post för `_dmarc.utskick` (lades in 10 dec för SES). En domän får bara ha **en** DMARC-post. Lägg därför inte in en andra. Redigera den befintliga och lägg bara till `; rua=mailto:rua@dmarc.brevo.com` i slutet av värdet, om Brevo ber om det. SES-posterna för DKIM och bounce kan ligga kvar, de krockar inte.
5. SPF behövs inte för domänautentiseringen enligt Brevos hjälpsida. Den ligger redan där för SES.
6. Tryck **Authenticate** i Brevo. Det kan ta upp till 48 timmar. Tills domänen är grön: skicka ingenting.

## Steg 3, avsändare
- **Settings**, **Senders, Domains, IPs**, fliken **Senders**: lägg till `utskick@utskick.danielssongentry.se` (samma som `EMAIL_FROM_ADDRESS` i Hostinger). Brevo kan skicka ett bekräftelsemejl dit. Kan du inte ta emot det, säg till.

## Steg 4, API-nyckel
1. **SMTP & API**, fliken **API Keys**, **Generate a new API key**, namn "D&G Utskick". Kopiera nyckeln direkt, den visas en gång.
2. Kontrollera **Security**, **Authorised IPs**. Om Brevo blockerar okända IP-adresser måste Hostingers adress tillåtas, annars får vi fel 401 från Brevo vid sändning (jag har inte kunnat verifiera det här i kontot).
3. Lägg nyckeln i Hostinger hPanel som miljövariabel `BREVO_API_KEY`. Klistra den inte i chatten.

## Steg 5, webhook-token och webhooken
1. Skapa en token. I PowerShell, i mappen `Documents\D-G-Utskick`: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Kopiera resultatet.
2. Lägg den som `BREVO_WEBHOOK_TOKEN` i Hostinger hPanel, och lägg samma token plus nyckeln tillfälligt i filen `.env.local` på din dator (rader `BREVO_API_KEY=...`, `BREVO_WEBHOOK_TOKEN=...`, `APP_BASE_URL=https://utskick.danielssongentry.se`). `.env.local` checkas aldrig in.
3. Starta om appen i Hostinger så att tokenen gäller.
4. I PowerShell i samma mapp: `npm.cmd run brevo:webhook -- create`. Skriptet skapar webhooken hos Brevo med din token och skriver aldrig ut nyckeln. Kontrollera med `npm.cmd run brevo:webhook -- list`. Får du ett felmeddelande från Brevo: skicka mig meddelandet (inte nyckeln).

## Steg 6, slå på Brevo i appen
- Hostinger hPanel: `EMAIL_PROVIDER=brevo`. Starta om. Gå tillbaka till `ses` för att växla tillbaka.
- Kör därefter hela checklistan i `docs/LEVERANSTEST-BREVO.md` (särskilt steg 4: kommer våra List-Unsubscribe-headers fram oförändrade?).

## Vad som fortfarande är overifierat
Brevos regler för massutskick via transaktions-API (steg 0), att List-Unsubscribe-headers släpps igenom, webhookens händelsenamn (`hardBounce`, `softBounce`, `spam`, `blocked`, `invalid` i skriptet), meddelande-id-formatet, gränser och pris, och om nya konton kräver manuell granskning. Inget ska lovas Sågenvägen förrän leveranstestet är grönt.
