"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ExclusionsEditor } from "@/components/exclusions";
import { CopyButton, Dialog, GroupFacts, Toast } from "@/components/ui";
import type { AdminActionResult, AdminView } from "@/lib/groups";
import { ApiError, absoluteUrl, api, forgetLink, inr, saveLink, setAdminSession, whatsappUrl } from "@/lib/client";

const OCCASIONS = ["Secret Santa", "Christmas", "New Year's Eve", "Diwali", "Office party", "Birthday", "Other"];

export default function AdminPage() {
  return (
    <Suspense>
      <Admin />
    </Suspense>
  );
}

function Admin() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const created = useSearchParams().get("created") === "1";
  const [view, setView] = useState<AdminView | null>(null);
  const [gate, setGate] = useState<null | "pin_required" | "pin_not_set">(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [editDetails, setEditDetails] = useState(false);
  const [confirm, setConfirm] = useState<null | "redraw" | "delete">(null);
  const [countdown, setCountdown] = useState(10);

  const load = useCallback(async () => {
    try {
      const v = await api<AdminView>(`/api/admin/${token}`);
      setView(v);
      setGate(null);
      saveLink({ kind: "admin", token, groupName: v.group.name });
    } catch (e) {
      if (e instanceof ApiError && (e.code === "pin_required" || e.code === "pin_not_set")) {
        setGate(e.code);
        return;
      }
      if (e instanceof ApiError && e.status === 404) forgetLink(token);
      setLoadError((e as Error).message);
    }
  }, [token]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  async function act(body: Record<string, unknown>, success?: (r: AdminActionResult) => string | null): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const r = await api<AdminActionResult>(`/api/admin/${token}`, { body });
      setView(r.view);
      const msg = success?.(r);
      if (msg) setToast(msg);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const changedMsg = (r: AdminActionResult) => {
    const changed = (r.changedNames ?? []).filter(Boolean);
    return changed.length ? `Updated. These people now have a different name to buy for: ${changed.join(", ")}. They'll see it next time they open their link.` : "Saved.";
  };

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setPinError(null);
    try {
      const r = await api<{ adminSession: string }>(`/api/admin/${token}`, { body: { action: "unlock", pin: pinInput } });
      setAdminSession(token, r.adminSession);
      setPinInput("");
      await load();
    } catch (err) {
      setPinError((err as Error).message);
    }
  }

  if (gate) {
    return (
      <form className="narrow card" onSubmit={unlock}>
        <h2>🔒 Organiser PIN</h2>
        <p className="muted">
          {gate === "pin_not_set" ? "This group has no PIN yet. Choose one (4 to 8 digits) to protect the organiser page." : "Enter the PIN you chose when you created this group."}
        </p>
        <input className="input" inputMode="numeric" autoComplete="off" maxLength={8} autoFocus aria-label="Organiser PIN" value={pinInput} onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ""))} />
        {pinError && <p className="error" role="alert">{pinError}</p>}
        <button className="btn" type="submit" disabled={pinInput.length < 4}>{gate === "pin_not_set" ? "Set PIN and open" : "Unlock"}</button>
      </form>
    );
  }

  if (loadError) {
    return (
      <div className="narrow card warn">
        <h2>Can&apos;t open this group</h2>
        <p>{loadError}</p>
        <Link href="/" className="btn">Go home</Link>
      </div>
    );
  }
  if (!view) return <p className="muted">Loading…</p>;

  const { group, participants } = view;
  const groupLink = absoluteUrl(`/join/${group.inviteCode}`);
  const inviteText = `🎁 You're invited to "${group.name}"${group.budget ? ` (budget ${inr(group.budget)})` : ""}. Open the link, tap your name and make your wish list: ${groupLink}`;
  const drawn = group.status === "drawn";
  const revealPending = drawn && group.revealAt !== null && group.revealAt > view.now;
  const me = participants.find((p) => p.isOrganizer);

  return (
    <>
      {created && (
        <div className="card tint" data-testid="created-banner">
          <h3>Your group is ready 🎉</h3>
          <p>
            <strong>Bookmark this page.</strong> Its address is the only key to manage the group, since there are no accounts. We&apos;ve also saved it on this device.
          </p>
          <CopyButton text={absoluteUrl(`/admin/${token}`)} label="Copy organiser link" className="btn small" />
        </div>
      )}

      <section className="card">
        <div className="row between">
          <h1 style={{ margin: 0 }}>{group.name}</h1>
          <button className="btn secondary small" onClick={() => setEditDetails(true)}>Edit details</button>
        </div>
        <GroupFacts date={group.date} budget={group.budget} organizerName={group.organizerName} occasion={group.occasion} />
        {group.message && <p style={{ whiteSpace: "pre-wrap" }}>“{group.message}”</p>}
        {group.reusesPreviousPairs && <p className="pill gold">Last time&apos;s pairs will be avoided where possible</p>}
        {me && (
          <p style={{ marginTop: 8 }}>
            <Link href={`/me/${me.token}`}>Open my own page (my drawn name and wish list) →</Link>
          </p>
        )}
      </section>

      <section className="card">
        <h2>1. Invite people</h2>
        <p className="hint">Share one link with everyone. Each person opens it and taps their own name. Or send each person their personal link below.</p>
        <div className="row">
          <input className="input grow" readOnly value={groupLink} aria-label="Group link" onFocus={(e) => e.currentTarget.select()} />
          <CopyButton text={groupLink} label="Copy group link" className="btn small" />
          <a className="btn secondary small" href={whatsappUrl(inviteText)} target="_blank" rel="noreferrer">Share on WhatsApp</a>
        </div>
      </section>

      <section className="card">
        <div className="row between">
          <h2>2. People ({participants.length})</h2>
          <span className="hint">{participants.filter((p) => p.claimed).length} joined{drawn ? ` · ${participants.filter((p) => p.viewedResult).length} have seen their name` : ""}</span>
        </div>
        <table className="table" data-testid="people">
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th className="hide-sm">Wish list</th>
              <th style={{ textAlign: "right" }}>Personal link</th>
            </tr>
          </thead>
          <tbody>
            {participants.map((p) => {
              const link = absoluteUrl(`/me/${p.token}`);
              return (
                <tr key={p.id} data-testid={`person-${p.name}`}>
                  <td>
                    <strong>{p.name}</strong> {p.isOrganizer && <span className="pill">you</span>}
                    <div className="row" style={{ gap: 2 }}>
                      <button className="btn link small" onClick={() => setRenaming({ id: p.id, name: p.name })}>Rename</button>
                      <button className="btn link small" style={{ color: "var(--berry)" }} onClick={() => setRemoving({ id: p.id, name: p.name })}>Remove</button>
                    </div>
                  </td>
                  <td>
                    {p.watching ? <span className="pill green">here now</span> : p.claimed ? <span className="pill green">joined</span> : <span className="pill">not joined</span>}{" "}
                    {drawn && (p.viewedResult ? <span className="pill green">seen name</span> : <span className="pill gold">not seen yet</span>)}{" "}
                    {p.resultChanged && <span className="pill red">name changed</span>}
                  </td>
                  <td className="hide-sm">{p.wishCount ? `${p.wishCount} item${p.wishCount > 1 ? "s" : ""}` : <span className="muted">empty</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                      <CopyButton text={link} label="Copy" />
                      <a className="btn secondary small" target="_blank" rel="noreferrer" href={whatsappUrl(`🎁 ${p.name}, here is your personal link for "${group.name}". Keep it to yourself: ${link}`)}>
                        WhatsApp
                      </a>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <form
          className="row"
          style={{ marginTop: 12 }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act({ action: "addParticipant", name: newName }, (r) => (drawn ? changedMsg(r) : `${newName.trim()} added.`))) setNewName("");
          }}
        >
          <input className="input grow" placeholder="Add a person" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} aria-label="New person's name" />
          <button className="btn" disabled={busy || !newName.trim()}>Add</button>
        </form>
        {drawn && <p className="hint" style={{ marginTop: 8 }}>Adding or removing someone after the draw changes as few pairs as possible. Only the people affected get a new name.</p>}
      </section>

      <section className="card">
        <h2>3. Exclusions</h2>
        {participants.length < 3 ? (
          <p className="hint">Add at least 3 people to set exclusions.</p>
        ) : (
          <ExclusionsEditor
            people={participants}
            excludes={view.excludes}
            onChange={async (excludes) => {
              await act({ action: "setExclusions", excludes }, (r) => (drawn ? changedMsg(r) : "Exclusions saved."));
            }}
          />
        )}
      </section>

      <section className="card" data-testid="draw-section">
        <h2>4. Draw names</h2>
        {!drawn && (
          <>
            {view.cannotDrawReason ? (
              <p className="error-text">{view.cannotDrawReason}</p>
            ) : (
              <p className="hint">
                Everyone will see only the name they drew. You won&apos;t see who drew whom either. {participants.filter((p) => !p.claimed).length > 0 && `${participants.filter((p) => !p.claimed).length} people haven't joined yet, but that's fine: they'll see their name when they open their link.`}
              </p>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn berry" disabled={!view.canDraw || busy} onClick={() => act({ action: "draw", revealInSeconds: 0 }, () => "Names drawn! Everyone can now open their link to see who they're buying for.")}>
                Draw names now
              </button>
              <span className="muted">or</span>
              <select className="input" style={{ width: "auto" }} value={countdown} onChange={(e) => setCountdown(Number(e.target.value))} aria-label="Countdown length">
                {[10, 30, 60, 120].map((s) => (
                  <option key={s} value={s}>{s} second countdown</option>
                ))}
              </select>
              <button className="btn secondary" disabled={!view.canDraw || busy} onClick={() => act({ action: "draw", revealInSeconds: countdown }, () => "Live draw started! Everyone with their page open will see their name at the same time.")}>
                Start live draw
              </button>
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              Live draw: ask everyone to open their personal page first. {participants.filter((p) => p.watching).length} of {participants.length} are on their page right now.
            </p>
          </>
        )}
        {drawn && (
          <>
            {revealPending ? (
              <p><span className="pill gold">Live draw in progress</span> Names appear for everyone in {Math.max(0, Math.ceil((group.revealAt! - view.now) / 1000))} seconds.</p>
            ) : (
              <p><span className="pill green">Names drawn</span> {participants.filter((p) => p.viewedResult).length} of {participants.length} people have seen their name.</p>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn secondary" onClick={() => setConfirm("redraw")} disabled={busy}>Redraw everyone</button>
              <button
                className="btn secondary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await api<AdminActionResult>(`/api/admin/${token}`, { body: { action: "copyForNextTime" } });
                    if (r.newAdminSession) setAdminSession(r.newAdminToken!, r.newAdminSession);
                    router.push(`/admin/${r.newAdminToken}?created=1`);
                  } catch (e) {
                    setError((e as Error).message);
                    setBusy(false);
                  }
                }}
              >
                Start next year&apos;s draw with this group
              </button>
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h3>Danger zone</h3>
        <button className="btn danger" onClick={() => setConfirm("delete")}>Delete this group</button>
      </section>

      {error && (
        <div className="toast" role="alert" style={{ background: "var(--berry)" }} onClick={() => setError(null)}>
          {error}
        </div>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />

      {renaming && (
        <Dialog onClose={() => setRenaming(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act({ action: "renameParticipant", participantId: renaming.id, name: renaming.name }, () => "Name updated.")) setRenaming(null);
            }}
          >
            <h3>Rename</h3>
            <input className="input" autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} aria-label="New name" />
            {error && <div className="error-text">{error}</div>}
            <div className="row" style={{ marginTop: 14, justifyContent: "flex-end" }}>
              <button type="button" className="btn secondary" onClick={() => setRenaming(null)}>Cancel</button>
              <button className="btn" disabled={busy}>Save</button>
            </div>
          </form>
        </Dialog>
      )}

      {removing && (
        <Dialog onClose={() => setRemoving(null)}>
          <h3>Remove {removing.name}?</h3>
          <p>
            Their personal link will stop working and their wish list will be deleted.
            {drawn && " The person who drew them will get a new name, and as few other pairs as possible will change."}
          </p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn secondary" onClick={() => setRemoving(null)}>Cancel</button>
            <button className="btn berry" disabled={busy} onClick={async () => { if (await act({ action: "removeParticipant", participantId: removing.id }, (r) => (drawn ? changedMsg(r) : `${removing.name} removed.`))) setRemoving(null); else setRemoving(null); }}>
              Remove
            </button>
          </div>
        </Dialog>
      )}

      {confirm === "redraw" && (
        <Dialog onClose={() => setConfirm(null)}>
          <h3>Redraw everyone?</h3>
          <p>Everyone gets a brand new name, and all anonymous questions are cleared. People who already saw their name will be told it changed.</p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn secondary" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn berry" disabled={busy} onClick={async () => { await act({ action: "redraw", revealInSeconds: 0 }, () => "Names redrawn."); setConfirm(null); }}>Redraw</button>
          </div>
        </Dialog>
      )}

      {confirm === "delete" && (
        <Dialog onClose={() => setConfirm(null)}>
          <h3>Delete {group.name}?</h3>
          <p>This removes the group, every wish list and every link for good. It can&apos;t be undone.</p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn secondary" onClick={() => setConfirm(null)}>Cancel</button>
            <button
              className="btn berry"
              onClick={async () => {
                try {
                  await api(`/api/admin/${token}`, { method: "DELETE" });
                  forgetLink(token);
                  router.push("/");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Delete for good
            </button>
          </div>
        </Dialog>
      )}

      {editDetails && <DetailsDialog view={view} onClose={() => setEditDetails(false)} onSave={(b) => act({ action: "updateDetails", ...b }, () => "Details saved.")} />}
    </>
  );
}

function DetailsDialog({ view, onClose, onSave }: { view: AdminView; onClose: () => void; onSave: (b: Record<string, unknown>) => Promise<boolean> }) {
  const g = view.group;
  const [name, setName] = useState(g.name);
  const [occasion, setOccasion] = useState<string>(g.occasion);
  const [date, setDate] = useState(g.date ?? "");
  const [budget, setBudget] = useState(g.budget ? String(g.budget) : "");
  const [message, setMessage] = useState(g.message);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          if (await onSave({ name, occasion, date: date || null, budget: budget || null, message })) onClose();
          else setError("Please check the details.");
        }}
      >
        <h3>Group details</h3>
        <div>
          <label className="field" htmlFor="d-name">Name</label>
          <input id="d-name" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="field" htmlFor="d-occ">Occasion</label>
          <select id="d-occ" className="input" value={occasion} onChange={(e) => setOccasion(e.target.value)}>
            {OCCASIONS.map((o) => <option key={o}>{o}</option>)}
          </select>
        </div>
        <div>
          <label className="field" htmlFor="d-date">Date (leave empty if not decided)</label>
          <input id="d-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="field" htmlFor="d-budget">Budget in ₹ (leave empty for none)</label>
          <input id="d-budget" className="input" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </div>
        <div>
          <label className="field" htmlFor="d-msg">Message</label>
          <textarea id="d-msg" className="input" rows={3} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />
        </div>
        {error && <div className="error-text">{error}</div>}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button className="btn">Save</button>
        </div>
      </form>
    </Dialog>
  );
}
