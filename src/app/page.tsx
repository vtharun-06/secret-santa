import Link from "next/link";
import { SavedGroups } from "./saved-groups";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div>
          <h1>Draw names for your Secret Santa, and keep the surprise.</h1>
          <p className="muted">
            Add your group, set who shouldn&apos;t draw whom, and share one link. Everyone sees only the name they drew, plus that
            person&apos;s wish list. No sign-up needed.
          </p>
          <div className="row" style={{ marginTop: 18 }}>
            <Link href="/new" className="btn berry">Start drawing names →</Link>
          </div>
        </div>
        <div className="hero-art" aria-hidden>
          <div style={{ fontSize: 120 }}>🎁</div>
        </div>
      </section>

      <SavedGroups />

      <section className="card">
        <h2>How it works</h2>
        <div className="steps" style={{ marginTop: 12 }}>
          {[
            ["Add names", "Enter everyone taking part. You can add or remove people later, or let them add themselves."],
            ["Set exclusions", "Stop couples or housemates drawing each other. We only let you pick rules that still allow a fair draw."],
            ["Share the link", "Send the group link on WhatsApp or anywhere. Each person taps their own name to join."],
            ["Draw", "Draw instantly, or run a live countdown so everyone sees their name at the same moment."],
            ["Wish lists & questions", "Everyone keeps a wish list, and can ask the person they're buying for a question anonymously."],
          ].map(([t, d], i) => (
            <div key={t}>
              <div className="step-num">{i + 1}</div>
              <h3>{t}</h3>
              <p className="muted">{d}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
