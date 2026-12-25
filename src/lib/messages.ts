/** Maps database error codes (never raw SQL errors) to Swedish text for the user. */
const TEXT: Record<string, string> = {
  duplicate: "Adressen finns redan i listan.",
  suppressed: "Adressen har tidigare avregistrerats eller tagits bort och kan inte läggas till igen.",
  invalid_email: "Det ser inte ut som en giltig e-postadress.",
  status_locked: "Den här adressen har avregistrerat sig eller studsat och kan inte ändras eller aktiveras om.",
  forbidden: "Du har inte behörighet att göra det här.",
  too_many_rows: "Filen har för många rader (högst 5 000).",
  terms_not_accepted: "Du behöver godkänna villkoren för adresslistan först.",
  terms_outdated: "Villkoren har ändrats medan sidan var öppen. Läs den nya texten och godkänn igen.",
  draft_too_long: "Texten är för lång (högst 20 000 tecken).",
  draft_not_found: "Utkastet finns inte, eller är inte längre ett utkast, och kan inte ändras.",
  attestation_required: "Ange intygets referens (3–200 tecken, en rad).",
  terms_unchecked: "Kryssa i rutan för att bekräfta villkoret.",
  audience_changed: "Listan har ändrats sedan du såg antalet mottagare. Ingenting köades. Kontrollera antalet och försök igen.",
  daily_limit_exceeded: "Utskicket skulle ge fler mejl än föreningens dagsgräns tillåter. Ingenting köades. Kontakta D&G om gränsen ska höjas.",
  no_recipients: "Det finns inga mottagare att skicka till. Ingenting köades.",
  subject_required: "Ämnesraden är tom. Skriv ett ämne först.",
  body_required: "Texten är tom. Skriv en text först.",
  bad_count: "Antalet mottagare kunde inte läsas. Försök igen.",
  bad_state: "Det går inte att göra det med utskicket i det läge det är i just nu. Ladda om sidan och se vad som gäller.",
  confirm_mismatch: "Antalet du skrev stämmer inte med antalet mottagare. Ingenting köades. Skriv siffran som står i rutan.",
  confirm_cancel: "Kryssa i rutan för att bekräfta att utskicket ska avbrytas. Ingenting ändrades.",
  render_failed: "Texten kunde inte göras om till ett mejl. Kontrollera länkarna i texten. Ingenting köades.",
  campaign_not_found: "Utskicket finns inte.",
};
export function friendly(message: string | undefined): string {
  return TEXT[message ?? ""] ?? "Något gick fel. Försök igen, eller kontakta D&G om det upprepas.";
}
export const NOTICE: Record<string, string> = {
  added: "Adressen lades till.", updated: "Ändringarna sparades.", activated: "Adressen är aktiv igen.",
  deactivated: "Adressen är avaktiverad och får inga utskick.", deleted: "Adressen togs bort.",
  draft_saved: "Utkastet sparades.", draft_deleted: "Utkastet togs bort.",
  queued: "Utskicket är köat. Det skickas när sändaren kör.", already_queued: "Utskicket var redan köat. Ingenting köades en gång till.",
  paused: "Utskicket är pausat. Inget mer skickas förrän du återupptar det.", resumed: "Utskicket är återupptaget och köat igen.",
  cancelled: "Utskicket är avbrutet. Mejl som inte hunnit skickas skickas aldrig.",
  terms_accepted: "Tack. Villkoret är godkänt och du kan använda adresslistan.",
};
