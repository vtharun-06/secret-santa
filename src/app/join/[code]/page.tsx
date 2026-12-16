"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Dialog, GroupFacts } from "@/components/ui";
import type { JoinView } from "@/lib/groups";
import { api, saveLink, savedLinks } from "@/lib/client";

export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [view, setView] = useState<JoinView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [known, setKnown] = useState<{ token: string; name: string }[]>([]);

  useEffect(() => {
    api<JoinView>(`/api/join/${code}`)
      .then((v) => {
        setView(v);
        // If this device already joined this group, offer to continue.
        const names = new Set(v.people.map((p) => p.name));
        setKnown(savedLinks().filter((l) => l.kind === "me" && l.groupName === v.group.name && names.has(l.personName ?? "")).map((l) => ({ token: l.token, name: l.personName! })));
      })
      .catch((e) => setLoadError(e.message));
  }, [code]);

  async function go(body: Record<string, unknown>, name: string) {
    setBusy(true);
    setError(null);
    try {
      const { token } = await api<{ token: string }>(`/api/join/${code}`, { body });
      saveLink({ kind: "me", token, groupName: view!.group.name, personName: name });
      router.push(`/me/${token}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setPicked(null);
    }
  }

  if (loadError)
    return (
      <div className="narrow card warn">
        <h2>Can&apos;t open this group</h2>
        <p>{loadError}</p>
        <Link href="/" className="btn">Go home</Link>
      </div>
    );
  if (!view) return <p className="muted">Loading…</p>;

  return (
    <div className="narrow">
      <section className="card">
        <p className="muted" style={{ marginBottom: 4 }}>You&apos;re invited to</p>
        <h1>{view.group.name}</h1>
        <GroupFacts {...view.group} />
        {view.group.message && <p style={{ whiteSpace: "pre-wrap" }}>“{view.group.message}”</p>}
      </section>

      {known.length > 0 && (
        <section className="card tint">
          {known.map((k) => (
            <div key={k.token} className="row between">
              <span>You joined on this device as <strong>{k.name}</strong>.</span>
              <Link className="btn small" href={`/me/${k.token}`}>Continue as {k.name}</Link>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Which one are you?</h2>
        <p className="hint">Tap your own name. Once you pick it, nobody else can.</p>
        <div className="choices" data-testid="names">
          {view.people.map((p) => (
            <button key={p.id} className="choice" disabled={p.claimed || busy} onClick={() => setPicked({ id: p.id, name: p.name })} title={p.claimed ? "Already joined" : undefined}>
              {p.name} {p.claimed && <span className="pill green" style={{ marginLeft: 4 }}>joined</span>}
            </button>
          ))}
        </div>
        {view.people.length === 0 && <p className="muted">Nobody has been added yet.</p>}
        <p className="hint" style={{ marginTop: 12 }}>Your name shows as joined but you lost your link? Ask the organiser to send you your personal link.</p>
      </section>

      {view.canSelfAdd ? (
        <section className="card">
          <h3>Not on the list?</h3>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (newName.trim()) go({ name: newName }, newName.trim());
            }}
          >
            <input className="input grow" placeholder="Your name" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} aria-label="Your name" />
            <button className="btn" disabled={busy || !newName.trim()}>Add me</button>
          </form>
        </section>
      ) : (
        view.group.status === "drawn" && <p className="hint">Names have already been drawn. If you&apos;re missing, ask the organiser to add you.</p>
      )}

      {error && <div className="card warn" role="alert">{error}</div>}

      {picked && (
        <Dialog onClose={() => setPicked(null)}>
          <h3>Are you {picked.name}?</h3>
          <p>Only pick your own name. You&apos;ll get a personal page that shows the name you draw.</p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn secondary" onClick={() => setPicked(null)}>No</button>
            <button className="btn" disabled={busy} onClick={() => go({ participantId: picked.id }, picked.name)}>Yes, I&apos;m {picked.name}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
