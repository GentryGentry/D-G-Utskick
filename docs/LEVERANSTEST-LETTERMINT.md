# Leveranstest för Lettermint (D-039)

## Resultat 20 dec 2026 (Allen, dev-databasen, testföreningen "M5 Leveranstest", Free-plan)
- Webhook: testhändelserna `webhook.test` och `message.hard_bounced` svarade 200 (signaturen stämmer).
- Test 1: 4 mottagare, alla Levererade (klart på under en minut). Den avregistrerade adressen fick inget, som avsett.
- Rubriker (läst i raw-källan i `info@`-brevlådan): `List-Unsubscribe` är vår egen https-länk, `List-Unsubscribe-Post: List-Unsubscribe=One-Click` bevarad, båda ingår i DKIM. SPF, DKIM (två signaturer, en på `utskick.danielssongentry.se`) och DMARC = pass. Returadress på vår egen domän (`lm-bounces.utskick.danielssongentry.se`). En avanmälningslänk i texten (vår). Lettermint la till `List-ID`.
- Test 2: 5 mottagare, 4 Levererade och 1 Studsad (`finnsinte-lm1@danielssongentry.se`), adressen stängdes av automatiskt.
- Avanmälan via länken längst ner: fungerade (adressen blev Avregistrerad). Ett-klicks-POST ej provad mot ett riktigt Lettermint-mejl (enhetstestad). Gmails egen knapp "Avsluta prenumeration" syntes inte för den nya avsändaren, vilket är normalt för låg volym.
- Klagomål: inte provat (Microsoft skickar inte alltid rapporten). Inkorg i Gmail, Outlook (live.com) och `info@`: kom fram.
- Slutsats: tekniskt godkänt för en liten pilot. Skriftlig bekräftelse från Lettermint finns sedan 21 dec. Kvar före Sågenvägens riktiga lista: Starter-plan, uppvärmning mot Outlook/Telia, produktions-Supabase.
- Slå på `message.suppressed` i webhooken när PR med stöd för den är mergad (annars ser hoppade mejl ut som skickade).


Gör det här före riktig sändning. Bara Allens egna testadresser i testföreningen "M5 Leveranstest" (inte Alfa eller Beta). Hemligheter skrivs bara i Hostinger hPanel och i Lettermints inställningar, aldrig i repot eller chatten. Inget köps före steg 7.

## 0. Konto och villkor
- [ ] Kontot verifierat (klart 20 dec), domänen `utskick.danielssongentry.se` verifierad.
- [ ] Projektet har en route av typen **Broadcast**. Skriv dess slug (standard `broadcast`).
- [x] EU-lagring, tillåten användning och DPA bekräftade skriftligt av Lettermints support 21 dec (se docs/STATUS.md). DPA gäller automatiskt; en signerad kopia kan göras på Compliance-sidan och rekommenderas före första kundutskick.
- [ ] Planen noterad. Free = 300 mejl per månad, Starter 10 euro = 10 000 per månad (verifiera på deras prissida före köp).

## 1. Miljövariabler (Hostinger hPanel, efter att koden är mergad och deployad)
- [ ] `LETTERMINT_API_TOKEN` (projektets token), `LETTERMINT_ROUTE` (slug), `EMAIL_PROVIDER=lettermint`. Starta om. Tillbaka till `ses` eller `console` för att växla.

## 2. Webhook
- [ ] Lettermint: Webhooks, Create webhook. URL `https://utskick.danielssongentry.se/api/webhooks/lettermint`. Händelser: `message.delivered`, `message.hard_bounced`, `message.soft_bounced`, `message.spam_complaint`, `message.failed`, `message.policy_rejected`.
- [ ] Kopiera signeringshemligheten (börjar med `whsec_`) till hPanel som `LETTERMINT_WEBHOOK_SECRET` och starta om.
- [ ] Skicka testhändelse (`webhook.test`): ska svara 200. Utan giltig signatur: 401.

## 3. Rubriker (avgör om Lettermint går att använda)
- [ ] Skicka ett testutskick till Allens Gmail. Öppna "Visa original".
- [ ] `List-Unsubscribe: <https://utskick.danielssongentry.se/unsubscribe/...>` är **vår**, inte Lettermints.
- [ ] `List-Unsubscribe-Post: List-Unsubscribe=One-Click` finns kvar (dokumentationen säger bara att de inte *lägger till* den när vi har egen länk).
- [ ] Mejlet har bara **en** avanmälningslänk i texten (vår egen i sidfoten), inte en andra från Lettermint.
- [ ] Gmails knapp "Avsluta prenumeration" avanmäler (adresslistan visar Avregistrerad).
- [ ] SPF, DKIM och DMARC = PASS. **Om vår List-Unsubscribe-Post saknas eller skrivs över: blockerare.**

## 4. Sändning och matchning
- [ ] Mottagarraden blir `sent` med ett message_id. Fel 422 på `reply_to` betyder att fältet ska vara en sträng, inte en lista (ändras i `lettermint-provider.ts`).
- [ ] `message.delivered` kommer: raden blir `delivered`. Hamnar den som "unmapped" i `provider_events` har id-formatet eller fältnamnen i webhooken en annan form än vi antog (data.message_id, data.metadata.recipient_id).

## 5. Studs och klagomål
- [ ] Hård studs: adress som inte finns (egen domän, ingen riktig person). Raden blir `bounced`, adressen spärrad. (Lettermint har också en egen spärrlista: kontrollera att en adress den hoppar över inte tyst räknas som levererad.)
- [ ] Klagomål: markera ett testmejl som skräppost hos Outlook och Gmail. Kommer inte alltid och kan dröja. Notera vad som hände.
- [ ] Om en mottagare avanmäler sig via en Lettermint-sida (inte vår): vi får inget besked (`message.unsubscribed` ignoreras). Det ska inte kunna hända när vår egen länk behålls. Bekräfta.

## 6. Leverans till inkorg
- [ ] Mejl till Gmail, Outlook (privat och live.com) och Telia/Bahnhof om adress finns. Skräppost eller inkorg? Skriv ned. Uppvärmning planeras före Sågenvägens lista.

## 7. Betalning (först när 0 till 6 är gröna)
- [ ] Starter (10 euro per månad) behövs för mer än 300 mejl per månad. Sågenvägen ensam är ~120 boende × några utskick per månad.
- [ ] Beslutsloggen uppdateras med verifierat pris och gränser.

## Känt och overifierat
- `reply_to` som lista, `metadata` som objekt och `Idempotency-Key`-rubrik är antaganden från dokumentationen. Fel ger 422 (rejected, ingen sändning), aldrig dubbelsändning.
- Om signeringsnyckeln inkluderar prefixet `whsec_` står inte i dokumentationen. Koden provar båda formerna.
- Mjuka studsar loggas bara, de avaktiverar inte adressen (som hos SES, M6).
- Webhookens `provider_events.provider` skrivs fortfarande som `ses` av databasfunktionen (känd begränsning från D-038).
