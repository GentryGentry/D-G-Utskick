# Leveranstest för Brevo (reserv till SES, D-038)

Gör det här först när Allen bestämt att Brevo ska provas. Inga riktiga adresser i listan, bara Allens egna testadresser. Hemligheter (API-nyckel, webhook-token) skrivs in i Hostingers miljövariabler och Brevos inställningar, aldrig i repot eller chatten.

## 0. Innan du börjar
- [ ] Brevo-konto skapat, EU-läge bekräftat (kontrollera vilket dataområde Brevo anger för kontot).
- [ ] Villkor/DPA med Brevo granskade (personuppgiftsbiträde).

## 1. Domän och DNS
- [ ] Lägg till `utskick.danielssongentry.se` som avsändardomän i Brevo (Senders, Domains & Dedicated IPs).
- [ ] Lägg in de DNS-poster Brevo visar (verifieringskod, DKIM, DMARC) i Hostinger hPanel. Använd exakt de värden Brevo visar.
- [ ] SPF: bara en SPF-post per namn. Slå ihop med befintlig, lägg inte till en andra.
- [ ] Domänen visar "autentiserad" i Brevo.
- [ ] **MAIL FROM / return-path:** kontrollera om Brevo låter oss använda egen subdomän. Om inte, notera det (DMARC-justering på SPF faller då tillbaka på DKIM, vilket oftast räcker).
- [ ] Avsändaradressen (`EMAIL_FROM_ADDRESS`) är en verifierad avsändare i Brevo.

## 2. Miljövariabler (Hostinger hPanel)
- [ ] `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY=<ny nyckel>`, `BREVO_WEBHOOK_TOKEN=<minst 24 slumptecken>`.
- [ ] Bygg om/starta om appen. Gå tillbaka till `EMAIL_PROVIDER=ses` för att växla tillbaka, inget annat behöver ändras.

## 3. Webhook
- [ ] Skapa webhooken via Brevos API (bearer-token kan sättas där; kontrollera i Brevos dokumentation "Secure webhook calls"). URL: `https://utskick.danielssongentry.se/api/webhooks/brevo`. Händelser: delivered, hard_bounce, soft_bounce, spam (complaint), blocked, invalid_email.
- [ ] Utan token eller med fel token: `401`. Med rätt token och en testhändelse från Brevo: `200`.
- [ ] Valfritt extra skydd: släpp bara igenom Brevos publicerade IP-intervall.

## 4. Headers (avgör om Brevo går att använda)
- [ ] Skicka ett testutskick till Allens egen Gmail. Öppna "Visa original".
- [ ] `List-Unsubscribe: <https://utskick.danielssongentry.se/unsubscribe/...>` finns och är **vår**, inte Brevos.
- [ ] `List-Unsubscribe-Post: List-Unsubscribe=One-Click` finns.
- [ ] Gmail visar "Avsluta prenumeration" överst, och ett klick avanmäler (kolla adresslistan).
- [ ] SPF, DKIM och DMARC = PASS i "Visa original".
- [ ] **Om headers saknas eller skrivs över: blockerare.** Då räcker inte Brevo för riktig sändning. Hör av dig innan något annat byggs.

## 5. Matchning och händelser
- [ ] Testutskick till egen adress: mottagarraden får status `sent` och ett message-id utan vinkelparenteser.
- [ ] Leveranshändelse kommer: raden blir `delivered`. Om den hamnar som "unmapped" (se `provider_events`): message-id har annat format än vi antog, och taggen (`recipient_id`) används inte som reserv när raden redan har id. Åtgärd behövs i koden.
- [ ] **Hård studs:** skicka till en adress som inte finns (en egen, ej riktig person). Raden blir `bounced`, personen avstängd, adressen i spärrlistan.
- [ ] **Klagomål:** markera ett testmejl som skräppost i en egen Gmail/Outlook. Raden blir `complained`, adressen spärrad. (Spam-händelser kommer inte alltid från alla mottagare, och kan dröja.)
- [ ] Brevos egen blockeringslista: kontrollera att en adress som studsat hos Brevo inte tyst "lyckas" (Brevo svarar 201 men skickar inte) utan att vi får `blocked`.

## 6. Gränser och kostnad
- [ ] Gratisnivån (300/dag enligt jämförelsen 16 dec, verifiera) räcker för Alfa 500/dygn? Nej: kontrollera betalplan innan riktig sändning. Sågenvägen 200 per utskick.
- [ ] Ange Brevos pris och gräns i beslutsloggen när det är verifierat på Brevos sida.
- [ ] Uppvärmning av domänen behövs även här (ny domän/IP).
