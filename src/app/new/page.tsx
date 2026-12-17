"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ExclusionsEditor } from "@/components/exclusions";
import { Exclusions, MAX_NAME_LENGTH, MAX_PARTICIPANTS, MIN_PARTICIPANTS, isFeasible, nameKey, normalizeName, validateNames } from "@/lib/draw";
import { api, formatDate, inr, saveLink, setAdminSession } from "@/lib/client";

const OCCASIONS = ["Secret Santa", "Christmas", "New Year's Eve", "Diwali", "Office party", "Birthday", "Other"];
const BUDGETS = [300, 500, 1000, 1500, 2000];
const STEPS = ["You", "Names", "Exclusions", "Occasion", "Date", "Budget", "Message & PIN", "Review"];

function upcomingDates(): { iso: string; label: string }[] {
  const now = new Date();
  const out: { iso: string; label: string }[] = [];
  const add = (d: Date) => {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!out.some((o) => o.iso === iso)) out.push({ iso, label: formatDate(iso)! });
  };
  // Next Saturday, then the coming 24 / 25 / 31 December.
  const sat = new Date(now);
  sat.setDate(now.getDate() + ((6 - now.getDay() + 7) % 7 || 7));
  add(sat);
  for (const [m, day] of [[11, 24], [11, 25], [11, 31]] as const) {
    let d = new Date(now.getFullYear(), m, day);
    if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d = new Date(now.getFullYear() + 1, m, day);
    add(d);
  }
  return out.sort((a, b) => a.iso.localeCompare(b.iso));
}

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function NewGroup() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [organizerName, setOrganizerName] = useState("");
  const [includeMe, setIncludeMe] = useState(true);
  const [names, setNames] = useState<string[]>(["", ""]);
  const [useExclusions, setUseExclusions] = useState<boolean | null>(null);
  const [excludes, setExcludes] = useState<Exclusions>({});
  const [occasion, setOccasion] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const [dateChoice, setDateChoice] = useState<string | null>(null); // iso | "none" | "other"
  const [otherDate, setOtherDate] = useState("");
  const [budgetChoice, setBudgetChoice] = useState<string | null>(null); // number | "none" | "other"
  const [otherBudget, setOtherBudget] = useState("");
  const [message, setMessage] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dates = useMemo(upcomingDates, []);

  // All participants in order; ids are index-based keys for the exclusion editor.
  const people = useMemo(() => {
    const list = [...(includeMe ? [organizerName] : []), ...names].map(normalizeName).filter(Boolean);
    return list.map((n) => ({ id: nameKey(n), name: n }));
  }, [includeMe, organizerName, names]);

  const rowNames = [...(includeMe ? [organizerName] : []), ...names];
  const nameErrors = validateNames(rowNames.map((n, i) => (normalizeName(n) ? n : `\u0001${i}`)));
  const offset = includeMe ? 1 : 0;

  const date = dateChoice === "none" ? null : dateChoice === "other" ? otherDate || null : dateChoice;
  const budget = budgetChoice === "none" ? null : budgetChoice === "other" ? Number(otherBudget.replace(/[,₹\s]/g, "")) : budgetChoice ? Number(budgetChoice) : null;

  // Keep exclusions consistent with the current names.
  const cleanExcludes: Exclusions = useMemo(() => {
    const ids = new Set(people.map((p) => p.id));
    const out: Exclusions = {};
    for (const p of people) out[p.id] = (excludes[p.id] ?? []).filter((r) => ids.has(r) && r !== p.id);
    return out;
  }, [people, excludes]);

  function validate(s: number): string | null {
    switch (s) {
      case 0: {
        const n = normalizeName(organizerName);
        if (!n) return "Please enter your name.";
        if (n.length > MAX_NAME_LENGTH) return `Names can be at most ${MAX_NAME_LENGTH} characters.`;
        return null;
      }
      case 1: {
        for (let i = 0; i < names.length; i++) {
          const err = nameErrors[i + offset];
          if (!normalizeName(names[i])) continue;
          if (err === "duplicate") return `${normalizeName(names[i])} has already been added.`;
          if (err === "too_long") return `Names can be at most ${MAX_NAME_LENGTH} characters.`;
        }
        if (people.length > MAX_PARTICIPANTS) return `A group can have at most ${MAX_PARTICIPANTS} people.`;
        return null;
      }
      case 2:
        if (people.length >= MIN_PARTICIPANTS && useExclusions === null) return "Choose your exclusions setting.";
        if (useExclusions && people.length >= MIN_PARTICIPANTS && !isFeasible(people.map((p) => p.id), cleanExcludes)) return "These exclusions make a fair draw impossible.";
        return null;
      case 3:
        if (!occasion) return "Choose what you're celebrating.";
        if (groupName.trim().length > 60) return "The group name can be at most 60 characters.";
        return null;
      case 4:
        if (!dateChoice) return "Choose a date, or pick “Not decided yet”.";
        if (dateChoice === "other" && !otherDate) return "Pick a date.";
        if (dateChoice === "other" && otherDate < todayLocal()) return "The date can't be in the past.";
        return null;
      case 5:
        if (!budgetChoice) return "Choose a budget, or pick “No budget”.";
        if (budgetChoice === "other" && (!Number.isInteger(budget) || (budget ?? 0) < 1 || (budget ?? 0) > 10_000_000))
          return "Enter a whole number of rupees, like 750.";
        return null;
      case 6:
        if (message.length > 500) return "The message can be at most 500 characters.";
        if (!/^\d{4,8}$/.test(pin)) return "Choose an organiser PIN of 4 to 8 digits.";
        return null;
      default:
        return null;
    }
  }

  function next() {
    const err = validate(step);
    setError(err);
    if (err) return;
    if (step === 3 && !groupName.trim()) setGroupName(`${occasion === "Other" ? "Gift exchange" : occasion} ${new Date().getFullYear()}`);
    if (step === 6 && !message.trim()) {
      // leave empty: optional
    }
    setStep(step + 1);
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const byName: Record<string, string[]> = {};
      if (useExclusions) {
        for (const p of people) byName[p.name] = (cleanExcludes[p.id] ?? []).map((r) => people.find((x) => x.id === r)!.name);
      }
      const res = await api<{ adminToken: string; adminSession: string }>("/api/groups", {
        body: {
          organizerName,
          includeOrganizer: includeMe,
          names: names.filter((n) => normalizeName(n)),
          excludesByName: useExclusions ? byName : undefined,
          occasion,
          name: groupName,
          date,
          budget,
          message,
          pin,
        },
      });
      setAdminSession(res.adminToken, res.adminSession);
      saveLink({ kind: "admin", token: res.adminToken, groupName: groupName || "My group" });
      router.push(`/admin/${res.adminToken}?created=1`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <div className="progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
        <div style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
      </div>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (step === STEPS.length - 1) create();
          else next();
        }}
      >
        {step === 0 && (
          <>
            <label className="field" htmlFor="org">What&apos;s your name?</label>
            <input id="org" className="input" autoFocus value={organizerName} maxLength={60} placeholder="Your name" onChange={(e) => setOrganizerName(e.target.value)} />
            <label className="row" style={{ marginTop: 12, gap: 8 }}>
              <input type="checkbox" checked={includeMe} onChange={(e) => setIncludeMe(e.target.checked)} />
              Include me in the draw
            </label>
          </>
        )}

        {step === 1 && (
          <>
            <h2>Who are you drawing names with?</h2>
            <p className="hint">Add everyone taking part. You can also add names later, or let people add themselves from the group link.</p>
            <div className="stack">
              {includeMe && <input className="input" value={normalizeName(organizerName)} disabled aria-label="Your name" />}
              {names.map((n, i) => {
                const err = normalizeName(n) ? nameErrors[i + offset] : undefined;
                return (
                  <div key={i}>
                    <div className="row" style={{ flexWrap: "nowrap" }}>
                      <input
                        className={`input ${err ? "error" : ""}`}
                        value={n}
                        maxLength={60}
                        placeholder={`Name ${i + 1 + offset}`}
                        aria-label={`Name ${i + 1 + offset}`}
                        onChange={(e) => {
                          const copy = [...names];
                          copy[i] = e.target.value;
                          if (i === names.length - 1 && e.target.value && names.length + offset < MAX_PARTICIPANTS) copy.push("");
                          setNames(copy);
                        }}
                      />
                      <button type="button" className="btn link" aria-label={`Remove name ${i + 1 + offset}`} onClick={() => setNames(names.length > 1 ? names.filter((_, j) => j !== i) : [""])}>
                        ✕
                      </button>
                    </div>
                    {err === "duplicate" && <div className="error-text">{normalizeName(n)} has already been added.</div>}
                    {err === "too_long" && <div className="error-text">Names can be at most {MAX_NAME_LENGTH} characters.</div>}
                  </div>
                );
              })}
            </div>
            <button type="button" className="btn secondary small" style={{ marginTop: 10 }} onClick={() => setNames([...names, ""])}>
              + Add another name
            </button>
            <p className="hint" style={{ marginTop: 10 }}>{people.length} {people.length === 1 ? "person" : "people"} so far. You need at least {MIN_PARTICIPANTS} to draw.</p>
          </>
        )}

        {step === 2 && (
          <>
            <h2>Want to exclude certain draws?</h2>
            {people.length < MIN_PARTICIPANTS ? (
              <p className="hint">You can set exclusions once at least {MIN_PARTICIPANTS} people are in the group. Carry on for now.</p>
            ) : (
              <>
                <p className="hint">This stops someone drawing a particular person, like their partner.</p>
                <div className="choices" style={{ marginBottom: 12 }}>
                  <button type="button" className={`choice ${useExclusions === false ? "selected" : ""}`} onClick={() => setUseExclusions(false)}>
                    No exclusions
                  </button>
                  <button type="button" className={`choice ${useExclusions === true ? "selected" : ""}`} onClick={() => setUseExclusions(true)}>
                    Set exclusions
                  </button>
                </div>
                {useExclusions && <ExclusionsEditor people={people} excludes={cleanExcludes} onChange={(e) => setExcludes(e)} />}
              </>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <h2>What are you celebrating?</h2>
            <div className="choices">
              {OCCASIONS.map((o) => (
                <button key={o} type="button" className={`choice ${occasion === o ? "selected" : ""}`} onClick={() => setOccasion(o)}>
                  {o}
                </button>
              ))}
            </div>
            {occasion && (
              <div style={{ marginTop: 14 }}>
                <label className="field" htmlFor="gname">Name of the group</label>
                <input id="gname" className="input" maxLength={60} value={groupName} placeholder={`${occasion === "Other" ? "Gift exchange" : occasion} ${new Date().getFullYear()}`} onChange={(e) => setGroupName(e.target.value)} />
              </div>
            )}
          </>
        )}

        {step === 4 && (
          <>
            <h2>When is the gift exchange?</h2>
            <div className="stack">
              {dates.map((d) => (
                <button key={d.iso} type="button" className={`choice ${dateChoice === d.iso ? "selected" : ""}`} style={{ width: "100%" }} onClick={() => setDateChoice(d.iso)}>
                  {d.label}
                </button>
              ))}
              <button type="button" className={`choice ${dateChoice === "other" ? "selected" : ""}`} style={{ width: "100%" }} onClick={() => setDateChoice("other")}>
                Another date…
              </button>
              {dateChoice === "other" && <input type="date" className="input" min={todayLocal()} value={otherDate} onChange={(e) => setOtherDate(e.target.value)} aria-label="Date" />}
              <button type="button" className={`choice ${dateChoice === "none" ? "selected" : ""}`} style={{ width: "100%" }} onClick={() => setDateChoice("none")}>
                Not decided yet
              </button>
            </div>
          </>
        )}

        {step === 5 && (
          <>
            <h2>How much should people spend?</h2>
            <div className="choices">
              {BUDGETS.map((b) => (
                <button key={b} type="button" className={`choice ${budgetChoice === String(b) ? "selected" : ""}`} onClick={() => setBudgetChoice(String(b))}>
                  {inr(b)}
                </button>
              ))}
              <button type="button" className={`choice ${budgetChoice === "other" ? "selected" : ""}`} onClick={() => setBudgetChoice("other")}>
                Other amount
              </button>
              <button type="button" className={`choice ${budgetChoice === "none" ? "selected" : ""}`} onClick={() => setBudgetChoice("none")}>
                No budget
              </button>
            </div>
            {budgetChoice === "other" && (
              <div className="row" style={{ marginTop: 12, flexWrap: "nowrap" }}>
                <span style={{ fontWeight: 700 }}>₹</span>
                <input className="input" inputMode="numeric" placeholder="750" value={otherBudget} onChange={(e) => setOtherBudget(e.target.value)} aria-label="Budget in rupees" />
              </div>
            )}
          </>
        )}

        {step === 6 && (
          <>
            <label className="field" htmlFor="msg">A message for the group (optional)</label>
            <textarea id="msg" className="input" rows={4} maxLength={500} value={message} placeholder="e.g. We'll swap gifts after lunch on Friday!" onChange={(e) => setMessage(e.target.value)} />
            <div className="hint">{message.length}/500</div>
            <label className="field" htmlFor="pin" style={{ marginTop: 16 }}>Organiser PIN (4 to 8 digits)</label>
            <input id="pin" className="input" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} placeholder="e.g. 4821" onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
            <div className="hint">You&apos;ll need this PIN to open the organiser page, so nobody else can change the group.</div>
          </>
        )}

        {step === 7 && (
          <>
            <h2>Check everything</h2>
            <ul className="list">
              <li><strong>Group:</strong> {groupName} ({occasion})</li>
              <li><strong>Organiser:</strong> {normalizeName(organizerName)} {includeMe ? "(taking part)" : "(not taking part)"}</li>
              <li><strong>People ({people.length}):</strong> {people.map((p) => p.name).join(", ") || "none yet"}</li>
              <li>
                <strong>Exclusions:</strong>{" "}
                {useExclusions && Object.values(cleanExcludes).some((l) => l.length)
                  ? people.filter((p) => cleanExcludes[p.id]?.length).map((p) => `${p.name} won't draw ${cleanExcludes[p.id].map((r) => people.find((x) => x.id === r)!.name).join(", ")}`).join("; ")
                  : "none"}
              </li>
              <li><strong>Date:</strong> {date ? formatDate(date) : "not decided"}</li>
              <li><strong>Budget:</strong> {budget ? inr(budget) : "no budget"}</li>
              {message.trim() && <li><strong>Message:</strong> {message}</li>}
            </ul>
            <p className="hint">Names are drawn later, when you press Draw on the next page. You can still change everything until then.</p>
          </>
        )}

        {error && <div className="error-text" role="alert" style={{ marginTop: 12 }}>{error}</div>}

        <div className="row" style={{ marginTop: 18, flexWrap: "nowrap" }}>
          {step > 0 && (
            <button type="button" className="btn secondary" onClick={() => { setError(null); setStep(step - 1); }} aria-label="Back">
              ←
            </button>
          )}
          <button type="submit" className="btn block" disabled={busy}>
            {step === STEPS.length - 1 ? (busy ? "Creating…" : "Create group") : "Continue →"}
          </button>
        </div>
        {step === 1 && (
          <button type="button" className="btn link" style={{ marginTop: 8 }} onClick={() => { setNames([""]); setError(null); setStep(2); }}>
            Add names later
          </button>
        )}
      </form>
    </div>
  );
}
