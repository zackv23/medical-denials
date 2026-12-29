import Link from "next/link";
import Nav from "@/components/Nav";
import Pricing from "@/components/Pricing";

const PRE = [
  ["🩺", "Missing documentation", "Prior auth, HMO referrals, CLIA numbers, NDCs on J-codes, accident dates on injury claims and attachments for unlisted codes."],
  ["🧬", "CPT / ICD-10 mismatches", "Diagnosis-to-test medical necessity, modifier 25 and QW, preventive age bands, vaccine admin pairs, bundled code pairs, 7th characters."],
  ["🏛️", "Payer-specific risk", "AHCCCS, Medicare, Medicare Advantage and commercial timely filing, S-codes and after-hours codes to Medicare, VFC SL modifiers."],
];
const POST = [
  ["📥", "Reads every 835", "Claim and line adjustments, CARC and RARC codes, contractual vs. patient responsibility vs. true denials."],
  ["🛠️", "Work path per denial", "Correct and resubmit, appeal, review or write off, with the exact fix and the RARC explained in plain English."],
  ["⏱️", "Deadlines that matter", "Appeal and reconsideration windows per payer: 60 days for AHCCCS plans, 120 days for Medicare, 180 for most commercial."],
];

export default function Home() {
  return (
    <>
      <Nav />
      <header className="hero wrap">
        <div className="eyebrow"><span className="pill gold">New</span> Pre-claim + post-claim scanning for Arizona clinics</div>
        <h1>
          Stop denials <span className="metal">before</span> they happen.<br />Recover the ones <span className="metal">after</span>.
        </h1>
        <p className="lead">
          Drop in an ANSI X12 837 before you submit and Proclaim flags missing documentation, coding mismatches and payer rules, with the fix and the dollars at stake for every claim.
          Drop in an 835 after you&apos;re paid and it sorts every denial into what to correct, what to appeal and by when.
        </p>
        <div className="row" style={{ justifyContent: "center" }}>
          <Link href="/signup" className="btn">Scan your first file free</Link>
          <Link href="/login" className="btn ghost">Sign in</Link>
        </div>
        <p className="muted small" style={{ marginTop: 18 }}>Primary care · Pediatrics · Urgent care · 837P · 837I · 835</p>
      </header>

      <section id="demo" className="wrap" style={{ marginTop: 8 }}>
        <div className="panel glow demo">
          <video src="/media/proclaim-demo.mp4" poster="/media/proclaim-demo-poster.jpg" autoPlay muted loop playsInline controls preload="metadata"
            aria-label="Proclaim demo: the same claim scanned before submission and triaged after the remit" />
        </div>
        <p className="muted small" style={{ textAlign: "center", marginTop: 10 }}>79-second demo with synthetic test claims: pre-claim 837 scan and post-claim 835 triage side by side.</p>
        <div className="row" style={{ justifyContent: "center", marginTop: 14 }}>
          <Link href="/signup" className="btn">Scan your first file free</Link>
          <a href="https://denialops.zvalos.workers.dev/audit.html?src=railway_demo" className="btn ghost">Get a free denial audit</a>
        </div>
      </section>

      <section id="scanners" className="section wrap">
        <div className="grid g2">
          <div className="panel glow">
            <span className="pill low">Before submission</span>
            <h2 style={{ marginTop: 12 }}>Pre-claim <span className="metal">scanner</span></h2>
            <p className="muted">Upload 837P or 837I files straight from your PM system or clearinghouse export. Every claim gets a risk level, plain-English remediation and an estimated recovery value.</p>
            <div className="grid" style={{ marginTop: 18 }}>
              {PRE.map(([i, t, d]) => (
                <div key={t} className="feature row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
                  <div className="icon">{i}</div>
                  <div><h3>{t}</h3><p>{d}</p></div>
                </div>
              ))}
            </div>
          </div>
          <div className="panel glow">
            <span className="pill medium">After adjudication</span>
            <h2 style={{ marginTop: 12 }}>Post-claim <span className="metal">scanner</span></h2>
            <p className="muted">Upload the 835 remittance from any payer. Proclaim separates real denials from contractual write-downs and ranks what is worth working first.</p>
            <div className="grid" style={{ marginTop: 18 }}>
              {POST.map(([i, t, d]) => (
                <div key={t} className="feature row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
                  <div className="icon">{i}</div>
                  <div><h3>{t}</h3><p>{d}</p></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="arizona" className="section wrap">
        <div className="panel">
          <div className="grid g2" style={{ alignItems: "center" }}>
            <div>
              <span className="pill gold">Built in Arizona</span>
              <h2 style={{ marginTop: 12 }}>Knows <span className="metal">AHCCCS</span> plans by name</h2>
              <p className="muted" style={{ lineHeight: 1.6 }}>
                Mercy Care, Banner University Family Care, Arizona Complete Health, Care1st, Molina Complete Care, UnitedHealthcare Community Plan, Health Choice Arizona, AIHP and KidsCare claims are treated as Arizona Medicaid even when the 837 says commercial, so the 6-month filing limit, QW and CLIA rules and VFC modifiers are checked correctly.
              </p>
            </div>
            <div className="grid">
              <div className="check">✦ <span><b>180-day</b> AHCCCS initial filing window flagged 30 days ahead</span></div>
              <div className="check">✦ <span><b>60-day</b> claim dispute window tracked on every AHCCCS denial</span></div>
              <div className="check">✦ <span><b>VFC</b> vaccines for patients under 19 checked for the SL modifier</span></div>
              <div className="check">✦ <span><b>Medicare JF</b> and Medicare Advantage rules for your 65+ patients</span></div>
            </div>
          </div>
        </div>
      </section>

      <section id="how" className="section wrap">
        <h2 style={{ textAlign: "center" }}>Three steps. <span className="metal">No integration project.</span></h2>
        <div className="grid g3" style={{ marginTop: 28 }}>
          {[
            ["1", "Export", "Download the 837 batch before you send it, or the 835 remit when it lands, from your PM or clearinghouse."],
            ["2", "Scan", "Upload it. Proclaim parses every loop and segment live: no templates, no mapping, no sample data."],
            ["3", "Fix and recover", "Work the list from the biggest dollars down. Mark claims fixed or submitted as you go."],
          ].map(([n, t, d]) => (
            <div key={n} className="panel feature">
              <div className="icon" style={{ fontWeight: 900 }}><span className="metal">{n}</span></div>
              <h3>{t}</h3>
              <p>{d}</p>
            </div>
          ))}
        </div>
        <div style={{ textAlign: "center", marginTop: 36 }}>
          <Link href="/signup" className="btn">Create your account</Link>
        </div>
      </section>

      <Pricing />

      <footer className="footer">
        <div className="wrap row">
          <span>© {new Date().getFullYear()} Proclaim · Medical Care Protocol</span>
          <span className="spacer" />
          <span>Suggestions only: a certified coder or the treating clinician confirms every change.</span>
        </div>
      </footer>
    </>
  );
}
