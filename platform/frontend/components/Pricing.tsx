import Link from "next/link";

export default function Pricing({ cta = true }: { cta?: boolean }) {
  return (
    <section id="pricing" className="section wrap">
      <div className="panel glow">
        <div className="grid g2" style={{ alignItems: "center" }}>
          <div>
            <span className="pill gold">Pricing</span>
            <h2 style={{ marginTop: 12 }}>No subscription. <span className="metal">A share of what we recover.</span></h2>
            <p className="muted" style={{ lineHeight: 1.6 }}>
              No setup fee and no monthly minimum. Scanning 837 and 835 files is free. You pay only on denied claims you work through Proclaim,
              and only after the payer pays them.
            </p>
            {cta && (
              <div className="row" style={{ marginTop: 18 }}>
                <Link href="/signup" className="btn">Scan your first file free</Link>
                <Link href="/billing" className="btn ghost">Set up billing</Link>
              </div>
            )}
          </div>
          <div className="grid">
            <div className="check price-row"><span>Prior-auth denials<br /><span className="muted small">CARC 15, 197, 198</span></span><b className="metal price">3%</b></div>
            <div className="check price-row"><span>All other denied claims<br /><span className="muted small">Recovered after correction or appeal</span></span><b className="metal price">⅓</b></div>
            <div className="check price-row"><span>Pre-claim and post-claim scans</span><b className="metal price">Free</b></div>
          </div>
        </div>
      </div>
    </section>
  );
}
