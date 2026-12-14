# M5: leveranstest (14 dec 2026)

Utfört av Allen i dev-Supabase (projektet "D&G Utskick") mot den riktiga appen på `https://utskick.danielssongentry.se`, med SES i **sandbox** (eu-north-1), `EMAIL_PROVIDER=ses`, arbetaren schemalagd varje minut (pg_cron + pg_net). Testföreningen "M5 Leveranstest" (slug `m5-test`, dagsgräns 20) har bara Allens egna, i SES verifierade adresser: 3 Gmail, 1 Outlook (live.com), `info@danielssongentry.se`. Inga riktiga boendeadresser.

## Resultat

| Test | Utskick | Resultat |
|---|---|---|
| Första sändning | M5 test 1, 5 mottagare | **Oklart** (5/5). Anropet till SES kastade ett fel som arbetaren inte loggade. Skickades aldrig om (D-002 fungerar). Orsak (troligen): IAM-policyn saknade mottagarens identitet, vilket sandbox kräver. Åtgärd: policyn `dg-utskick-send-only` ger `ses:SendEmail` på `identity/*` + konfigurationsuppsättningen. PR #17 loggar felnamnet (aldrig adressen). |
| Sändning efter åtgärd | M5 test 2, 5 mottagare | **5 av 5 Levererade.** Hela kedjan app → SES → SNS → webhook → databas fungerar. |
| Studs och klagomål (SES mailbox simulator) | M5 test 3, 6 mottagare (4 egna + `bounce@` + `complaint@simulator.amazonses.com`) | **4 Levererade, 1 Studsade, 1 Klagomål**, summan 6 av 6. |
| Status i adresslistan efter test 3 | skärmbild från Allen | `bounce@simulator…` står som **Studsade**, `complaint@simulator…` som **Klagomål**, båda utan knapp för att aktivera igen. Avregistrerad adress likaså. De fyra egna är Aktiva. |
| Avanmälan | länk i test 2, Gmail | Sidan visar knapp, svaret är neutralt ("Om länken var giltig får du inga fler utskick"). Adressen står som **Avregistrerad** i listan, utan åtgärdsknappar. |

## Autentisering (Gmail, "Visa original", test 2)
SPF **PASS**, DKIM **PASS** med `utskick.danielssongentry.se`, DMARC **PASS**. Levererat efter 1 sekund. Avsändare `M5 Leveranstest <utskick@utskick.danielssongentry.se>`.

## Inkorg eller skräppost
- Gmail (3 adresser) och `info@danielssongentry.se`: **inkorg**.
- Outlook/Hotmail: **skräppost** vid första sändningen. Autentiseringen är rätt, så orsaken är troligen att domänen är ny och saknar sändningshistorik hos Microsoft. Ska åtgärdas före Sågenvägens riktiga lista (se nedan).

## Ej bekräftat (Allen kontrollerar)
- Rubrikerna `List-Unsubscribe` och `List-Unsubscribe-Post` i det mottagna mejlet (Gmail, Visa original). Koden sätter dem och de ingår i ansökan till AWS, men de är inte sedda i ett riktigt mejl än.
- Om Outlook flyttar utskick efter att mejlet markerats "Inte skräp".

## Kända luckor
- **Mjuka studsar:** hanteras bara genom att de registreras. Avaktivering efter upprepade misslyckanden är inte byggd. Ansökan till AWS ska därför inte påstå det (texten i `SES-ANSOKAN.md` är rättad).
- Okänt utfall ("Oklart") skickas aldrig om automatiskt och ska utredas manuellt (D-002). Felnamnet finns nu i Hostingers runtime-logg (`provider threw`).
- Dev-appen och riktig sändning delar URL. Skicka **aldrig** från Alfa eller Beta med SES på (påhittade adresser). Använd testföreningen.

## Före Sågenvägens riktiga lista
1. AWS-kontot uppgraderat från Free plan, SES-produktionsansökan beviljad.
2. Prod-Supabase (Pro, Stockholm) med migrering 0001 till 0014, nya nycklar, ny `WORKER_SHARED_SECRET` och cron-jobbet i prod.
3. **Uppvärmning mot Outlook/Telia:** första utskicket till en liten del av listan, brev till de boende att lägga avsändaren bland kontakter, korta mejl utan mängd länkar och bilder.
4. DMARC kan skärpas från `p=none` när några veckor med rena rapporter finns.
