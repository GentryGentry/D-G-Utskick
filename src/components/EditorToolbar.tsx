"use client";

/** Buttons above the utskick text box. They only insert the same plain-text markers the renderer already understands. */
function edit(fn: (sel: string) => { text: string; select?: [number, number] }) {
  const el = document.getElementById("source") as HTMLTextAreaElement | null;
  if (!el) return;
  const { selectionStart: a, selectionEnd: b, value } = el;
  const r = fn(value.slice(a, b));
  el.focus();
  el.setRangeText(r.text, a, b, "end");
  if (r.select) el.setSelectionRange(a + r.select[0], a + r.select[1]);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const lines = (sel: string, f: (l: string, i: number) => string, ph: string) => {
  const t = (sel || ph).split("\n").map(f).join("\n");
  return { text: t };
};

export default function EditorToolbar() {
  const btn = { type: "button" as const, className: "link", style: { marginRight: ".9rem" } };
  return (
    <div role="toolbar" aria-label="Formatera text" style={{ margin: ".3rem 0" }}>
      <button {...btn} onClick={() => edit((s) => ({ text: `## ${s || "Rubrik"}` }))}>Rubrik</button>
      <button {...btn} onClick={() => edit((s) => { const t = s || "fet text"; return { text: `**${t}**`, select: [2, 2 + t.length] }; })}><strong>Fet</strong></button>
      <button {...btn} onClick={() => edit((s) => lines(s, (l) => `- ${l}`, "punkt"))}>Lista</button>
      <button {...btn} onClick={() => edit((s) => { const t = s || "länktext"; const p = `[${t}](https://`; return { text: `${p})`, select: [p.length, p.length] }; })}>Länk</button>
    </div>
  );
}
