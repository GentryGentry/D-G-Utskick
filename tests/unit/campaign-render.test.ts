import { describe, expect, it } from "vitest";
import { MAX_SOURCE, cleanSubject, parseLink, previewDocument, renderBody } from "../../src/lib/campaign-render";

const ALLOWED_TAGS = new Set(["h2", "h3", "p", "br", "ul", "ol", "li", "strong", "a"]);
/** Every tag in the output must be one the renderer writes itself. */
function tagsOf(html: string): string[] {
  return [...html.matchAll(/<\/?([a-zA-Z0-9]+)/g)].map((m) => m[1].toLowerCase());
}

describe("renderBody: formatting", () => {
  it("renders headings, bold, lists, links and paragraphs", () => {
    const r = renderBody("# Rubrik\n\nHej **alla**!\nNy rad.\n\n- ett\n- två\n\n1. först\n2. sedan\n\n## Under\n\n[Läs mer](https://example.com/a?b=1&c=2)");
    expect(r.html).toContain("<h2>Rubrik</h2>");
    expect(r.html).toContain("<p>Hej <strong>alla</strong>!<br>Ny rad.</p>");
    expect(r.html).toContain("<ul><li>ett</li><li>två</li></ul>");
    expect(r.html).toContain("<ol><li>först</li><li>sedan</li></ol>");
    expect(r.html).toContain("<h3>Under</h3>");
    expect(r.html).toContain('<a href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer" target="_blank">Läs mer</a>');
    expect(r.warnings).toEqual([]);
  });

  it("makes a plain-text version without markup, with links spelled out", () => {
    const r = renderBody("# Rubrik\n\nHej **alla**, se [stadgarna](https://example.com/stadgar).\n\n- ett\n- två");
    expect(r.text).toBe("RUBRIK\n\nHej alla, se stadgarna (https://example.com/stadgar/).\n\n- ett\n- två".replace("stadgar/)", "stadgar)"));
    expect(r.text).not.toMatch(/[<>*#]/);
  });

  it("does not repeat a link whose text is the address itself", () => {
    expect(renderBody("[https://example.com/](https://example.com/)").text).toBe("https://example.com/");
  });

  it("leaves unbalanced bold markers as they are", () => {
    expect(renderBody("2 ** 3 och **inte klart").html).toBe("<p>2 ** 3 och **inte klart</p>");
    expect(renderBody("**ensam").html).toBe("<p>**ensam</p>");
  });

  it("an empty source gives an empty body", () => {
    expect(renderBody("").html).toBe("");
    expect(renderBody("   \n\n  ").text).toBe("");
  });

  it("keeps Swedish characters and emoji", () => {
    expect(renderBody("Å ä ö 🎉").html).toBe("<p>Å ä ö 🎉</p>");
  });
});

describe("renderBody: nothing the sender types can become markup", () => {
  const attacks = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<iframe src=https://evil.example></iframe>",
    '"><svg onload=alert(1)>',
    "<a href=\"javascript:alert(1)\">x</a>",
    "**<b onclick=x>fet</b>**",
    "# <style>body{display:none}</style>",
    "- <meta http-equiv=refresh content=0;url=https://evil.example>",
    "[<img src=x onerror=alert(1)>](https://example.com)",
    "[x](https://example.com/\"onmouseover=\"alert(1))",
    "&lt;script&gt; &#60;script&#62;",
  ];
  for (const a of attacks) {
    it(`only known tags come out for: ${a.slice(0, 40)}`, () => {
      const { html } = renderBody(a);
      expect(tagsOf(html).filter((t) => !ALLOWED_TAGS.has(t))).toEqual([]);
      expect(html).not.toMatch(/<(script|img|iframe|svg|style|meta|b|a href="javascript)/i);
      // no attribute can be injected: the only tag with attributes is <a>, written by us with fixed attributes
      for (const tag of html.match(/<[a-z0-9]+ [^>]*>/gi) ?? []) expect(tag).toMatch(/^<a href="[^"<>]*" rel="noopener noreferrer" target="_blank">$/);
    });
  }

  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "file:///etc/passwd", "ftp://example.com", "//evil.example", "https://user:pw@example.com", "https://", "mailto:inte-en-adress"]) {
    it(`refuses the link target ${bad}`, () => {
      const r = renderBody(`[klicka](${bad})`);
      expect(r.html).not.toContain("<a ");
      // a target with parentheses never matches the link pattern at all and stays plain text
      if (!bad.includes("(")) expect(r.warnings.length).toBe(1);
    });
  }

  it("a bad percent-escape in a mailto link does not throw (security audit 25 Dec)", () => {
    expect(() => renderBody("[x](mailto:%)")).not.toThrow();
    expect(renderBody("[x](mailto:%)").html).not.toContain("<a ");
  });

  it("accepts http (with a warning), https and mailto", () => {
    expect(renderBody("[a](https://example.com)").html).toContain('href="https://example.com/"');
    expect(renderBody("[a](mailto:styrelsen@example.com)").html).toContain('href="mailto:styrelsen@example.com"');
    const http = renderBody("[a](http://example.com)");
    expect(http.html).toContain('href="http://example.com/"');
    expect(http.warnings.join(" ")).toMatch(/http, inte https/);
  });

  it("warns when the link text looks like a different address than the target", () => {
    const r = renderBody("[www.nordea.se](https://nordea-login.example.com)");
    expect(r.warnings.join(" ")).toMatch(/nätfiske/);
    expect(renderBody("[www.example.com](https://example.com/sida)").warnings).toEqual([]);
    expect(renderBody("[Läs mer här](https://example.com)").warnings).toEqual([]);
  });

  it("removes control characters and bidirectional overrides", () => {
    const r = renderBody("a\u0000b‮c⁦d‎e\u0007f");
    expect(r.html).toBe("<p>abcdef</p>");
  });

  it("cuts a source that is too long and says so", () => {
    const r = renderBody("x".repeat(MAX_SOURCE + 500));
    expect(r.html.length).toBeLessThan(MAX_SOURCE + 20);
    expect(r.warnings.join(" ")).toMatch(/kortats/);
  });

  it("handles hostile input quickly (no catastrophic backtracking)", () => {
    const t0 = Date.now();
    renderBody(`${"[".repeat(5000)}${"**".repeat(5000)}${"](".repeat(2000)}`);
    renderBody("[" + "a".repeat(19000));
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe("parseLink", () => {
  it("normalises and strips www for comparison", () => {
    expect(parseLink("https://WWW.Example.com/x")?.host).toBe("example.com");
  });
  it("rejects credentials and odd schemes", () => {
    expect(parseLink("https://a:b@example.com")).toBeNull();
    expect(parseLink("javascript:alert(1)")).toBeNull();
  });
});

describe("cleanSubject", () => {
  it("is one line of at most 200 characters", () => {
    expect(cleanSubject("Hej\r\nBcc: x@y.z")).toBe("Hej Bcc: x@y.z");
    expect(cleanSubject("x".repeat(300))).toHaveLength(200);
    expect(cleanSubject("  mellanrum   här ")).toBe("mellanrum här");
  });
});

describe("previewDocument", () => {
  it("escapes the footer and the association name and forbids scripts and external resources", () => {
    const doc = previewDocument({ bodyHtml: "<p>x</p>", footerText: 'Styrelsen <script>alert(1)</script>\nTel 08-1', associationName: 'Brf "A" <b>' });
    expect(doc).not.toContain("<script");
    expect(doc).toContain("Styrelsen &lt;script&gt;alert(1)&lt;/script&gt;<br>Tel 08-1");
    expect(doc).toContain("Brf &quot;A&quot; &lt;b&gt;");
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toMatch(/<a [^>]*unsub/i);
  });
  it("shows a placeholder for an empty body", () => {
    expect(previewDocument({ bodyHtml: "", footerText: "", associationName: "X" })).toContain("(Tomt utskick)");
  });
});
