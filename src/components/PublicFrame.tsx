/** Frame for pages before sign-in (login, two-step verification): dark page, one light sheet. */
export default function PublicFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="public">
      <header className="public-head">{/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/dg-logo-white.svg" alt="D&G" width={44} height={45} /><span className="tag">Utskick</span></header>
      <main className="sheet">{children}</main>
      <footer className="public-foot">danielssongentry.se</footer>
    </div>
  );
}
