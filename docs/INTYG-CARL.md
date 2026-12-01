# Intyg från föreningen: adresserna har lämnats av de boende själva (mall v1)

Beslut D-033 (Q3 alternativ c): importerade adresser får utskick bara om föreningen skriftligt har intygat det här. Det här är en **mall**, inte juridisk rådgivning. Låt någon med juridisk kunskap läsa den en gång, helst tillsammans med personuppgiftsbiträdesavtalet (PUB) för Sågenvägen.

Mallen versioneras här i repot (ändra den bara genom en ny version). Det **underskrivna** intyget ligger inte i repot, se "Var intyget förvaras" nedan.

## Text att skicka till styrelsen (fyll i [hakparenteser])

> **Intyg om e-postadresser, version 1**
> Referens: INTYG-[ALFA/BETA/FÖRENINGENS KORTNAMN]-[ÅÅÅÅ-MM-DD]
>
> Föreningen: [Brf …], organisationsnummer [……]
>
> Jag, [Carls fullständiga namn], [roll i styrelsen], intygar för föreningens räkning att:
> 1. E-postadresserna i filen [filnamn], exporterad [datum] och innehållande [antal] adresser, kommer från de boendes egna anmälningar i Egrannar. Varje boende har själv lämnat sin adress för att få föreningens information.
> 2. Inga adresser kommer från andra register, köpta eller hämtade listor, eller har lagts in av någon annan än personen själv.
> 3. Föreningen använder adresserna bara för föreningens egna utskick till de boende, via D&G Utskick.
> 4. Styrelsen har gett mig i uppdrag att lämna det här intyget (styrelsebeslut [datum], eller protokoll § [nr]).
> 5. Om en boende vill avregistrera sig eller få sin adress raderad gör föreningen det utan dröjsmål, och jag ska kunna visa hur Egrannars anmälan såg ut och vad de boende fick veta när de lämnade sin adress.
>
> Ort och datum: [……]
> Namn och underskrift: [……]

Ett svarsmejl från Carl räcker **inte** som underskrift om du inte kan visa att det kom från hans egen adress och att texten ovan fanns med i mejlet. Bäst är PDF med underskrift (BankID-signering går bra).

## Vad du som D&G ska göra (i den här ordningen)
1. Kolla att PUB-avtalet med föreningen är på plats **innan** du tar emot eller importerar några adresser. Föreningen är ansvarig för adresserna, D&G är biträde.
2. Be Carl skicka in underlag på hur Egrannars anmälan fungerade (skärmbild eller text: vad stod det när en boende lämnade sin adress?). Står det bara "få information från föreningen" är det en svag grund för ett nytt verktyg, och då behöver föreningen skicka ett första mejl som berättar om bytet och ger alla en chans att avregistrera sig. Ta det med den som läser avtalet.
3. Fyll i mallen, låt Carl skriva under, spara enligt nedan.
4. Importera i appen (`/admin/import`), välj **rätt förening**, skriv intygets referens i fältet och bocka i rutan.

## Var intyget förvaras
- Underskriven PDF: D&G:s avtalsmapp för föreningen **och** en länk/kopia under "Projekt – Avtal & juridik" i Notion. Namnge den med referensen, till exempel `INTYG-ALFA-2026-12-03.pdf`.
- Referensen skrivs in vid importen och sparas i appens granskningslogg (`subscribers.imported`, `attestation=…`). Då går det att para ihop varje import med ett intyg i efterhand.
- Själva adresslistan (CSV) lagras aldrig i Notion, mejl eller chattar. Radera filen efter importen.
- Ett intyg gäller bara den fil det hänvisar till. Ny fil, nytt intyg.
