/** Shown at once on a tab change while the server renders the page. */
export default function Loading() {
  return (
    <main className="wrap" aria-busy="true" aria-label="Loading">
      <div className="top">
        <div className="skel big" style={{ width: "45%" }} />
      </div>
      <div className="skel" style={{ width: "55%", margin: "4px 0 18px" }} />
      <section className="card planning">
        <div className="skel big" />
        <div className="skel" />
        <div className="skel" style={{ width: "80%" }} />
      </section>
      <section className="card planning">
        <div className="skel" />
        <div className="skel" style={{ width: "65%" }} />
      </section>
    </main>
  );
}
