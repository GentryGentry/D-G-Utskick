import Link from "next/link";
import { requireFullAuth } from "@/lib/auth";
import { canManage, loadContext } from "@/lib/tenant";

/** Plain-language help for the people who use the tool. Text only: no data is read besides the user's own role. */
export default async function HelpPage({ searchParams }: { searchParams: Promise<{ tenant?: string }> }) {
  const { tenant } = await searchParams;
  const { supabase, user } = await requireFullAuth();
  const { current } = await loadContext(supabase, user.id, tenant);
  const q = current ? `?tenant=${current.id}` : "";
  const staff = current ? canManage(current.role) : false;
  return (
    <>
      <nav className="top"><Link href={`/app${q}`}>← Start</Link></nav>
      <h1>Hjälp</h1>
      {current && <p className="muted">Förening: <strong>{current.name}</strong>. Du är {staff ? "utskickare" : "med i styrelsen (du kan följa utskicken och läsa utkast)"}.</p>}

      {staff ? <UtskickareHelp q={q} /> : <StyrelseHelp />}

      <h2>Vanliga frågor</h2>
      <h3>Kan jag ta tillbaka ett utskick som redan gått iväg?</h3>
      <p>Nej. Ett mejl som lämnat systemet går inte att hämta tillbaka. Därför ber vi dig skriva siffran för antal mottagare innan du köar, och därför kan du förhandsgranska och skicka testmejl först.</p>
      <h3>Någon vill inte ha fler mejl. Vad gör jag?</h3>
      <p>Inget. Varje mejl har en länk &quot;Avregistrera dig&quot; längst ner. Den som trycker på den får inga fler utskick, och det sker av sig självt. Du kan också avaktivera adressen i listan.</p>
      <h3>Vad betyder &quot;Studsade&quot; och &quot;Klagomål&quot;?</h3>
      <p><strong>Studsade</strong> är adresser som inte finns eller inte tar emot post. De stängs av automatiskt. <strong>Klagomål</strong> är mottagare som markerat mejlet som skräppost. De stängs också av, och du behöver inte göra något.</p>
      <h3>Varför kom mejlet inte till en boende?</h3>
      <p>Titta först i adresslistan: är adressen aktiv? Be sedan den boende kolla skräpposten, och lägga avsändaren bland sina kontakter. Hos Outlook och Hotmail hamnar nya avsändare ofta i skräpposten de första gångerna.</p>
      <h3>Mejlet ser konstigt ut i min mejlprogram.</h3>
      <p>Använd förhandsgranskningen (dator- och mobilvy) före sändning. Håll mejlet enkelt: rubriker, stycken, listor och länkar. Bilder och egna färger stöds inte.</p>

      <h2>Behöver du mer hjälp?</h2>
      <p>Kontakta D&amp;G på <a href="mailto:info@danielssongentry.se">info@danielssongentry.se</a>. Skriv aldrig lösenord eller inloggningskoder i mejl.</p>
    </>
  );
}

function UtskickareHelp({ q }: { q: string }) {
  return (
    <>
      <h2>Så skickar du ett utskick, steg för steg</h2>
      <ol>
        <li><strong>Logga in.</strong> Med e-post, lösenord och engångskoden från din autentiseringsapp. Första gången får du också godkänna ett kort villkor om hur adresslistan får användas.</li>
        <li><strong>Kontrollera adresslistan</strong> (<Link href={`/app/list${q}`}>Adresslista</Link>). Här ser du alla som får utskick. Du kan lägga till en adress, söka, filtrera på etikett, exportera, ändra och avaktivera. Bara <em>aktiva</em> adresser får mejl. Den som avregistrerat sig, studsat eller klagat är avstängd och får inga fler.</li>
        <li><strong>Skriv utskicket</strong> (<Link href={`/app/campaigns${q}`}>Utskick</Link> → Nytt utskick). Fyll i ämne och skriv texten som i ett vanligt mejl: <strong>en tom rad ger nytt stycke</strong>, mer behövs inte. Vill du ha rubrik, fet text, lista eller länk markerar du texten och trycker på knappen ovanför rutan (Rubrik, Fet, Lista, Länk). Sidfot och avregistreringslänk läggs till automatiskt.</li>
        <li><strong>Förhandsgranska.</strong> Kontrollera dator- och mobilvyn och läs varningarna. Sidan visar hur många mottagare utskicket skulle nå.</li>
        <li><strong>Köa utskicket.</strong> På bekräftelsesidan skriver du antalet mottagare och trycker <em>Köa utskicket</em>. Därefter går mejlen iväg, en och en, vanligtvis inom några minuter. Det finns en dagsgräns för hur många mejl föreningen kan skicka per dygn.</li>
        <li><strong>Följ utskicket</strong> på statussidan: hur många som är skickade, levererade, studsade och hoppade över. Du ser aldrig vem som gjort vad, bara siffror. Du kan pausa, återuppta eller avbryta medan det pågår.</li>
      </ol>
      <h2>Bra att veta</h2>
      <ul>
        <li>Avsändarnamnet är föreningens namn, och <strong>svar</strong> från boende går till föreningens egen svarsadress (inte till D&amp;G).</li>
        <li>Vi mäter inte vem som öppnar eller klickar. Det är ett medvetet val av integritetsskäl.</li>
        <li>Studsade och avregistrerade adresser tas inte bort ur listan, men de skickas aldrig till igen.</li>
        <li>Importera en större lista gör D&amp;G tillsammans med dig, mot ett skriftligt intyg från styrelsen.</li>
      </ul>
    </>
  );
}

function StyrelseHelp() {
  return (
    <>
      <h2>Vad du kan göra som styrelsemedlem</h2>
      <ul>
        <li><strong>Läsa utkast och skickade utskick</strong> under Utskick, och förhandsgranska hur de ser ut.</li>
        <li><strong>Följa siffrorna</strong>: hur många som fått, studsat och avregistrerat sig. Du ser aldrig enskilda adresser.</li>
        <li>Du kan inte skicka utskick eller ändra listan. Det gör föreningens utskickare.</li>
      </ul>
    </>
  );
}
