"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CopyButton, GroupFacts, Toast } from "@/components/ui";
import type { MeView, WishItem } from "@/lib/groups";
import { giftPhoto, giftsFor } from "@/lib/gifts";
import { ApiError, absoluteUrl, api, forgetLink, inr, saveLink } from "@/lib/client";

export default function MePage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<MeView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [clockSkew, setClockSkew] = useState(0);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const v = await api<MeView>(`/api/me/${token}`);
      setView(v);
      setClockSkew(v.reveal.now - Date.now());
      setNow(v.reveal.now);
      saveLink({ kind: "me", token, groupName: v.group.name, personName: v.me.name });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) forgetLink(token);
      setLoadError((e as Error).message);
    }
  }, [token]);

  // Poll quickly while waiting for a draw, slowly afterwards.
  const revealed = view?.reveal.revealed ?? false;
  useEffect(() => {
    load();
    const t = setInterval(load, revealed ? 15000 : 3000);
    return () => clearInterval(t);
  }, [load, revealed]);

  // Smooth countdown ticking, then fetch the result the moment it's due.
  const revealAt = view?.reveal.revealAt ?? null;
  const fetchedAfterReveal = useRef(false);
  useEffect(() => {
    if (!revealAt || revealed) return;
    fetchedAfterReveal.current = false;
    const tick = () => {
      const n = Date.now() + clockSkew;
      setNow(n);
      if (n >= revealAt && !fetchedAfterReveal.current) {
        fetchedAfterReveal.current = true;
        load();
      }
    };
    tick();
    const t = setInterval(tick, 200);
    return () => clearInterval(t);
  }, [revealAt, revealed, clockSkew, load]);

  async function act(body: Record<string, unknown>, msg: string) {
    try {
      setView(await api<MeView>(`/api/me/${token}`, { body }));
      setToast(msg);
      return true;
    } catch (e) {
      setToast((e as Error).message);
      return false;
    }
  }

  if (loadError)
    return (
      <div className="narrow card warn">
        <h2>Can&apos;t open this page</h2>
        <p>{loadError}</p>
        <Link href="/" className="btn">Go home</Link>
      </div>
    );
  if (!view) return <p className="muted">Loading…</p>;

  const { group, me, reveal, receiver } = view;
  const secondsLeft = revealAt ? Math.max(0, Math.ceil((revealAt - now) / 1000)) : 0;

  return (
    <div className="narrow">
      <section className="card">
        <p className="muted" style={{ marginBottom: 4 }}>Hi {me.name} 👋</p>
        <h1>{group.name}</h1>
        <GroupFacts {...group} />
        {group.message && <p style={{ whiteSpace: "pre-wrap" }}>“{group.message}”</p>}
        <div className="row">
          <CopyButton text={absoluteUrl(`/me/${token}`)} label="Copy my personal link" />
          <span className="hint">Keep this link to yourself. It shows your drawn name.</span>
        </div>
        {view.adminToken && (
          <p style={{ marginTop: 10 }}>
            <Link href={`/admin/${view.adminToken}`}>← Back to organising this group</Link>
          </p>
        )}
      </section>

      {me.resultChanged && reveal.revealed && (
        <section className="card warn" data-testid="changed-notice">
          <strong>Heads up: the name you drew has changed</strong>, because the group was updated. Your new name is below.
          <div style={{ marginTop: 8 }}>
            <button className="btn small" onClick={() => act({ action: "ackChange" }, "Got it.")}>OK, got it</button>
          </div>
        </section>
      )}

      <section className="card" data-testid="result" style={{ textAlign: "center" }}>
        {group.status === "open" && (
          <>
            <h2>Names haven&apos;t been drawn yet</h2>
            <p className="muted">{group.organizerName} will draw names soon. Meanwhile, fill in your wish list below so your Secret Santa knows what you&apos;d like.</p>
          </>
        )}
        {group.status === "drawn" && !reveal.revealed && (
          <>
            <h2>Live draw starting…</h2>
            <div className="countdown" data-testid="countdown">{secondsLeft}</div>
            <p className="muted">{reveal.watching} of {reveal.total} people are watching. Everyone sees their name at the same moment.</p>
          </>
        )}
        {reveal.revealed && receiver && (
          <>
            {!opened && !me.resultChanged ? (
              <>
                <h2>Your name is ready</h2>
                <div className="gift" role="button" tabIndex={0} aria-label="Open your gift" onClick={() => setOpened(true)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setOpened(true)}>
                  <div className="box" />
                  <div className="ribbon-v" />
                  <div className="lid" />
                  <div className="bow">🎀</div>
                </div>
                <button className="btn berry" onClick={() => setOpened(true)}>Tap to reveal</button>
              </>
            ) : (
              <>
                <p className="muted">You&apos;re buying a gift for</p>
                <div className="big-name" data-testid="receiver-name">{receiver.name}</div>
                <p className="hint">Shh! Keep it a secret.</p>
              </>
            )}
          </>
        )}
      </section>

      {reveal.revealed && receiver && (opened || me.resultChanged) && (
        <>
          <section className="card">
            <h2>{receiver.name}&apos;s wish list</h2>
            {receiver.wishlist.length ? (
              <ul className="list">
                {receiver.wishlist.map((w) => (
                  <li key={w.id}>
                    {w.text}{" "}
                    {w.url && (
                      <a href={w.url} target="_blank" rel="noreferrer nofollow">(link)</a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{receiver.name} hasn&apos;t added any wishes yet. Ask them a question below!</p>
            )}
          </section>
          <AskSection view={view} onAsk={(text) => act({ action: "ask", text }, "Question sent anonymously.")} />
        </>
      )}

      {reveal.revealed && view.questionsForMe.length > 0 && (
        <section className="card">
          <h2>Questions from your Secret Santa</h2>
          <p className="hint">Your Secret Santa asked these anonymously. Your answer helps them pick your gift.</p>
          <ul className="list">
            {view.questionsForMe.map((q) => (
              <AnswerItem key={q.id} q={q} onAnswer={(answer) => act({ action: "answer", questionId: q.id, answer }, "Answer sent.")} />
            ))}
          </ul>
        </section>
      )}

      <WishlistEditor budget={group.budget} items={me.wishlist} onSave={(items) => act({ action: "setWishlist", items }, "Wish list saved.")} />

      <Toast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}

function AskSection({ view, onAsk }: { view: MeView; onAsk: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  return (
    <section className="card">
      <h2>Ask {view.receiver!.name} a question</h2>
      <p className="hint">They won&apos;t know it was you. It shows up as “from your Secret Santa”.</p>
      {view.myQuestions.length > 0 && (
        <ul className="list" style={{ marginBottom: 10 }}>
          {view.myQuestions.map((q) => (
            <li key={q.id}>
              <strong>You:</strong> {q.text}
              <br />
              {q.answer ? (
                <span><strong>{view.receiver!.name}:</strong> {q.answer}</span>
              ) : (
                <span className="muted">No answer yet</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onAsk(text)) setText("");
        }}
      >
        <input className="input grow" maxLength={300} placeholder="e.g. What's your favourite colour?" value={text} onChange={(e) => setText(e.target.value)} aria-label="Your question" />
        <button className="btn" disabled={!text.trim()}>Ask</button>
      </form>
    </section>
  );
}

function AnswerItem({ q, onAnswer }: { q: { id: string; text: string; answer: string | null }; onAnswer: (a: string) => Promise<boolean> }) {
  const [answer, setAnswer] = useState(q.answer ?? "");
  const [editing, setEditing] = useState(!q.answer);
  return (
    <li>
      <strong>Secret Santa:</strong> {q.text}
      {editing ? (
        <form
          className="row"
          style={{ marginTop: 6 }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onAnswer(answer)) setEditing(false);
          }}
        >
          <input className="input grow" maxLength={500} value={answer} placeholder="Your answer" onChange={(e) => setAnswer(e.target.value)} aria-label="Your answer" />
          <button className="btn small" disabled={!answer.trim()}>Reply</button>
        </form>
      ) : (
        <div>
          <strong>You:</strong> {q.answer}{" "}
          <button className="btn link small" onClick={() => setEditing(true)}>Edit</button>
        </div>
      )}
    </li>
  );
}

function WishlistEditor({ budget, items, onSave }: { budget: number | null; items: WishItem[]; onSave: (items: { id?: string; text: string; url: string | null }[]) => Promise<boolean> }) {
  const [rows, setRows] = useState(items.map((i) => ({ ...i, url: i.url ?? "" })));
  const [dirty, setDirty] = useState(false);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!dirty) setRows(items.map((i) => ({ ...i, url: i.url ?? "" })));
  }, [items, dirty]);

  async function save(next: typeof rows) {
    setRows(next);
    setDirty(true);
    const ok = await onSave(next.map((r) => ({ id: r.id, text: r.text, url: r.url || null })));
    if (ok) setDirty(false);
    return ok;
  }

  return (
    <section className="card" data-testid="my-wishlist">
      <h2>My wish list</h2>
      <p className="hint">Only the person who draws you can see this.</p>
      {rows.length > 0 ? (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.id} className="row between">
              <span className="grow">
                {r.text}{" "}
                {r.url && (
                  <a href={r.url} target="_blank" rel="noreferrer nofollow">(link)</a>
                )}
              </span>
              <button className="btn link small" style={{ color: "var(--berry)" }} onClick={() => save(rows.filter((x) => x.id !== r.id))} aria-label={`Remove ${r.text}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing yet. Add a few ideas!</p>
      )}
      <GiftIdeas budget={budget} have={rows.map((r) => r.text)} onAdd={(t) => save([...rows, { id: Math.random().toString(36).slice(2, 10), text: t, url: "" }])} disabled={rows.length >= 30} />
      <form
        className="stack"
        style={{ marginTop: 10 }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          if (await save([...rows, { id: Math.random().toString(36).slice(2, 10), text: text.trim(), url: url.trim() }])) {
            setText("");
            setUrl("");
          } else {
            setRows(rows);
          }
        }}
      >
        <input className="input" maxLength={200} placeholder="A wish, e.g. a cosy blanket" value={text} onChange={(e) => setText(e.target.value)} aria-label="Wish" />
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input className="input grow" maxLength={500} placeholder="Link (optional)" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Wish link" />
          <button className="btn" disabled={!text.trim() || rows.length >= 30}>Add</button>
        </div>
      </form>
    </section>
  );
}

function GiftIdeas({ budget, have, onAdd, disabled }: { budget: number | null; have: string[]; onAdd: (t: string) => void; disabled: boolean }) {
  const [custom, setCustom] = useState<number | null>(null);
  const cap = budget ?? custom;
  const ideas = giftsFor(cap);
  return (
    <div className="gifts" data-testid="gift-ideas">
      <h3>🎁 Gift ideas{cap ? ` around ${inr(cap)}` : ""}</h3>
      {!budget && (
        <div className="row" style={{ marginBottom: 8 }}>
          {[500, 1000, 2000, 5000].map((b) => (
            <button key={b} type="button" className={`chip${custom === b ? " on" : ""}`} onClick={() => setCustom(custom === b ? null : b)}>up to {inr(b)}</button>
          ))}
        </div>
      )}
      <div className="gift-grid">
        {ideas.map((g) => (
          <div key={g.name} className="gift">
            <GiftPic name={g.name} emoji={g.emoji} tone={g.tone} />
            <strong>{g.name}</strong>
            <span className="muted">{inr(g.price)} · {g.tag}</span>
            <button type="button" className="btn small secondary" disabled={disabled || have.includes(g.name)} onClick={() => onAdd(g.name)}>
              {have.includes(g.name) ? "Added ✓" : "Add to wish list"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function GiftPic({ name, emoji, tone }: { name: string; emoji: string; tone: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    giftPhoto(name).then((u) => live && setSrc(u));
    return () => { live = false; };
  }, [name]);
  return (
    <div className={`gift-pic tone${tone}`} aria-hidden={!src}>
      {src ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={src} alt={name} loading="lazy" onError={() => setSrc(null)} /> : emoji}
    </div>
  );
}
