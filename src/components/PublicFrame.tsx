/** Frame for pages before sign-in (login, two-step verification): dark page, one light sheet. */
export default function PublicFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="public">
      <header className="public-head"><span className="mark">D<span>&amp;</span>G</span><span className="tag">Utskick</span></header>
      <main className="sheet">{children}</main>
      <footer className="public-foot">danielssongentry.se</footer>
    </div>
  );
}
