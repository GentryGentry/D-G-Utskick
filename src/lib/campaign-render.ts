// Turns what the sender typed into email-safe HTML and a plain-text version (milestone 3).
//
// Pure functions, no server-only imports, so they can be unit tested (tests/unit/campaign-render.test.ts).
//
// Safety by construction: the input is NEVER passed on as HTML. Every piece of text is escaped, and the only
// tags that can appear in the output are the ones this file writes itself (h2, h3, p, br, ul, ol, li, strong, a).
// Links are accepted only as http, https or mailto, and are rebuilt from the parsed URL, never copied.
//
// The text format ("Enkel text"):
//   # Rubrik               -> big heading        ## Underrubrik -> smaller heading
//   **fet stil**           -> bold
//   - punkt                -> bullet list        1. punkt       -> numbered list
//   [länktext](https://…)  -> link
//   blank line             -> new paragraph; a single line break stays a line break
//
// The body is stored WITHOUT footer and unsubscribe link (D-026). Both are added when each email is rendered.

export const MAX_SOURCE = 20000;
export const MAX_SUBJECT = 200;

export type Rendered = { html: string; text: string; warnings: string[] };

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Control characters and bidirectional overrides can make text look like something it is not. */
export function cleanText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[‪-‮⁦-⁩‎‏]/g, "");
}

/** Subject: one line, no control characters, at most 200 characters (the database has the same rule). */
export function cleanSubject(s: string): string {
  return cleanText(s).replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT);
}

type Url = { href: string; host: string; secure: boolean; display: string };

/** Accepts only http, https and mailto, no credentials in the address. Returns null for anything else. */
export function parseLink(raw: string): Url | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol === "mailto:") {
    let addr: string;
    try { addr = decodeURIComponent(u.pathname); } catch { return null; }  // bad %-escape: not a valid link
    if (!/^[^@\s<>"']+@[^@\s<>"']+$/.test(addr)) return null;
    return { href: u.href, host: "", secure: true, display: addr };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || !u.hostname) return null;
  return { href: u.href, host: u.hostname.replace(/^www\./, "").toLowerCase(), secure: u.protocol === "https:", display: u.href };
}

const LINK_RE = /\[([^\[\]\n]{1,200})\]\(([^()\s]{1,500})\)/g;
const BOLD_RE = /\*\*(?! )([^*\n]+?)(?<! )\*\*/g;
// "looks like a web address": the classic phishing pattern [bank.se](https://elsewhere.example)
const LOOKS_LIKE_ADDRESS = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i;

function inline(raw: string, warnings: string[]): { html: string; text: string } {
  let html = "", text = "", last = 0;
  const plain = (chunk: string) => {
    let h = "", t = "", i = 0;
    for (const m of chunk.matchAll(BOLD_RE)) {
      h += escapeHtml(chunk.slice(i, m.index)); t += chunk.slice(i, m.index);
      h += `<strong>${escapeHtml(m[1])}</strong>`; t += m[1];
      i = m.index + m[0].length;
    }
    h += escapeHtml(chunk.slice(i)); t += chunk.slice(i);
    html += h; text += t;
  };
  for (const m of raw.matchAll(LINK_RE)) {
    plain(raw.slice(last, m.index));
    last = m.index + m[0].length;
    const label = m[1].trim(), link = parseLink(m[2]);
    if (!link) {
      warnings.push(`Länken ${m[2].slice(0, 60)} är inte en giltig webbadress (bara http, https och mailto går). Den visas som vanlig text.`);
      html += escapeHtml(m[0]); text += m[0];
      continue;
    }
    if (!link.secure) warnings.push(`Länken ${link.href.slice(0, 80)} börjar med http, inte https. Många mejlprogram varnar för det.`);
    if (link.host && LOOKS_LIKE_ADDRESS.test(label)) {
      const shown = parseLink(/^https?:\/\//i.test(label) ? label : `https://${label}`);
      if (shown && shown.host !== link.host)
        warnings.push(`Länktexten "${label.slice(0, 60)}" ser ut som en annan adress än den länken går till (${link.host}). Det ser ut som nätfiske för mottagaren.`);
    }
    html += `<a href="${escapeHtml(link.href)}" rel="noopener noreferrer" target="_blank">${escapeHtml(label)}</a>`;
    text += label === link.display || label === link.href ? link.display : `${label} (${link.display})`;
  }
  plain(raw.slice(last));
  return { html, text };
}

/** Renders the source to a body fragment (no <html>, no footer) and a plain-text body. */
export function renderBody(source: string): Rendered {
  const warnings: string[] = [];
  let src = cleanText(source ?? "");
  if (src.length > MAX_SOURCE) { warnings.push(`Texten är längre än ${MAX_SOURCE} tecken och har kortats i förhandsgranskningen.`); src = src.slice(0, MAX_SOURCE); }

  const html: string[] = [], text: string[] = [];
  let para: string[] = [];
  let list: { kind: "ul" | "ol"; items: string[] } | null = null;

  const flushPara = () => {
    if (!para.length) return;
    const parts = para.map((l) => inline(l, warnings));
    html.push(`<p>${parts.map((p) => p.html).join("<br>")}</p>`);
    text.push(parts.map((p) => p.text).join("\n"));
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const parts = list.items.map((l) => inline(l, warnings));
    html.push(`<${list.kind}>${parts.map((p) => `<li>${p.html}</li>`).join("")}</${list.kind}>`);
    text.push(parts.map((p, i) => `${list!.kind === "ol" ? `${i + 1}.` : "-"} ${p.text}`).join("\n"));
    list = null;
  };

  for (const line of src.split("\n")) {
    const t = line.trimEnd();
    if (t.trim() === "") { flushPara(); flushList(); continue; }
    const h = /^(#{1,2}) +(\S.*)$/.exec(t);
    if (h) {
      flushPara(); flushList();
      const p = inline(h[2], warnings);
      html.push(`<h${h[1].length + 1}>${p.html}</h${h[1].length + 1}>`);
      text.push(h[1].length === 1 ? p.text.toUpperCase() : p.text);
      continue;
    }
    const li = /^(-|\d{1,3}\.) +(\S.*)$/.exec(t);
    if (li) {
      flushPara();
      const kind = li[1] === "-" ? "ul" : "ol";
      if (list && list.kind !== kind) flushList();
      if (!list) list = { kind, items: [] };
      list.items.push(li[2]);
      continue;
    }
    flushList();
    para.push(t);
  }
  flushPara(); flushList();
  return { html: html.join("\n"), text: text.join("\n\n"), warnings: [...new Set(warnings)] };
}

/**
 * The preview page around the body. Used only inside a sandboxed iframe (srcdoc): no scripts, no external
 * resources (the CSP meta forbids them), links are inert. The footer text is plain text from the association
 * and is escaped; the unsubscribe link is only a placeholder here because it is personal per recipient (M4).
 */
export function previewDocument(opts: { bodyHtml: string; footerText: string; associationName: string }): string {
  const footer = escapeHtml(cleanText(opts.footerText ?? "").trim()).replace(/\n/g, "<br>");
  return `<!doctype html><html lang="sv"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{margin:0;background:#f3f3f0;color:#1a1a1a;font:16px/1.55 Georgia,"Times New Roman",serif}
.wrap{max-width:36rem;margin:0 auto;background:#fff;padding:1.5rem 1.5rem 1rem}
h2{font:700 1.45rem/1.25 Arial,sans-serif;margin:1.2rem 0 .5rem}h3{font:700 1.15rem/1.3 Arial,sans-serif;margin:1.1rem 0 .4rem}
p{margin:.7rem 0}a{color:#1f4e79}ul,ol{padding-left:1.4rem}
.foot{border-top:1px solid #ccc;margin-top:1.8rem;padding-top:.9rem;font:13px/1.5 Arial,sans-serif;color:#555;overflow-wrap:anywhere}
.ph{text-decoration:underline;color:#777}
</style></head><body><div class="wrap">
${opts.bodyHtml || '<p style="color:#777">(Tomt utskick)</p>'}
<div class="foot">${footer ? `${footer}<br><br>` : ""}Utskick från ${escapeHtml(opts.associationName)}.<br>
<span class="ph">Avregistrera dig från utskick</span> (en personlig länk läggs in i varje mejl när utskicket skickas)</div>
</div></body></html>`;
}

/**
 * The finished mail (M4): the frozen body plus the footer and this recipient's own unsubscribe link (D-026).
 * Pure. The footer text comes from the association and is escaped. The link is built by us from a signed token.
 */
export function mailDocument(opts: { bodyHtml: string; footerText: string; associationName: string; unsubscribeUrl: string }): string {
  const footer = escapeHtml(cleanText(opts.footerText ?? "").trim()).replace(/\n/g, "<br>");
  const url = escapeHtml(opts.unsubscribeUrl);
  return `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{margin:0;background:#f3f3f0;color:#1a1a1a;font:16px/1.55 Georgia,"Times New Roman",serif}
.wrap{max-width:36rem;margin:0 auto;background:#fff;padding:1.5rem 1.5rem 1rem}
h2{font:700 1.45rem/1.25 Arial,sans-serif;margin:1.2rem 0 .5rem}h3{font:700 1.15rem/1.3 Arial,sans-serif;margin:1.1rem 0 .4rem}
p{margin:.7rem 0}a{color:#1f4e79}ul,ol{padding-left:1.4rem}
.foot{border-top:1px solid #ccc;margin-top:1.8rem;padding-top:.9rem;font:13px/1.5 Arial,sans-serif;color:#555;overflow-wrap:anywhere}
</style></head><body><div class="wrap">
${opts.bodyHtml}
<div class="foot">${footer ? `${footer}<br><br>` : ""}Utskick från ${escapeHtml(opts.associationName)}.<br>
<a href="${url}">Avregistrera dig från utskick</a></div>
</div></body></html>`;
}

export function mailText(opts: { bodyText: string; footerText: string; associationName: string; unsubscribeUrl: string }): string {
  const footer = cleanText(opts.footerText ?? "").trim();
  return `${opts.bodyText.trimEnd()}\n\n--\n${footer ? `${footer}\n\n` : ""}Utskick från ${cleanText(opts.associationName)}.\nAvregistrera dig från utskick: ${opts.unsubscribeUrl}\n`;
}
