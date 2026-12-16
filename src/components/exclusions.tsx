"use client";
import { useMemo, useState } from "react";
import { Exclusions, exclusionChoices } from "@/lib/draw";
import { Dialog } from "./ui";

/**
 * Per-person "won't draw" pickers. A name is greyed out when ticking it would make
 * a fair draw impossible, so the organizer can never save an impossible setup.
 */
export function ExclusionsEditor({
  people,
  excludes,
  onChange,
}: {
  people: { id: string; name: string }[];
  excludes: Exclusions;
  onChange: (next: Exclusions) => void | Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const ids = people.map((p) => p.id);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "?";
  return (
    <div className="stack">
      {people.map((p) => {
        const list = excludes[p.id] ?? [];
        return (
          <div key={p.id} className="row between" data-testid={`excl-row-${p.name}`}>
            <div className="grow">
              <strong>{p.name}</strong>{" "}
              {list.length ? (
                <>
                  <span className="muted">won&apos;t draw</span> {list.map(nameOf).join(", ")}
                </>
              ) : (
                <span className="muted">can draw anyone</span>
              )}
            </div>
            <button type="button" className="btn secondary small" onClick={() => setEditing(p.id)} aria-label={`Edit exclusions for ${p.name}`}>
              Edit
            </button>
          </div>
        );
      })}
      {editing && (
        <Picker
          giver={editing}
          giverName={nameOf(editing)}
          ids={ids}
          people={people}
          excludes={excludes}
          onClose={() => setEditing(null)}
          onSave={async (list) => {
            await onChange({ ...excludes, [editing]: list });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function Picker({
  giver,
  giverName,
  ids,
  people,
  excludes,
  onClose,
  onSave,
}: {
  giver: string;
  giverName: string;
  ids: string[];
  people: { id: string; name: string }[];
  excludes: Exclusions;
  onClose: () => void;
  onSave: (list: string[]) => Promise<void>;
}) {
  const [list, setList] = useState<string[]>(excludes[giver] ?? []);
  const [saving, setSaving] = useState(false);
  const choices = useMemo(() => exclusionChoices(ids, { ...excludes, [giver]: list }, giver), [ids, excludes, giver, list]);
  return (
    <Dialog onClose={onClose}>
      <h3>{giverName} won&apos;t draw…</h3>
      <p className="hint">Greyed-out names can&apos;t be excluded, because then there would be no fair way to draw.</p>
      <div className="stack">
        {people
          .filter((p) => p.id !== giver)
          .map((p) => {
            const checked = list.includes(p.id);
            const enabled = checked || choices[p.id];
            return (
              <label key={p.id} className={`check ${enabled ? "" : "disabled"}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!enabled}
                  onChange={(e) => setList(e.target.checked ? [...list, p.id] : list.filter((x) => x !== p.id))}
                />
                {p.name}
              </label>
            );
          })}
      </div>
      <div className="row" style={{ marginTop: 16, justifyContent: "flex-end" }}>
        <button className="btn secondary" type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn"
          type="button"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave(list);
            } finally {
              setSaving(false);
            }
          }}
        >
          Save
        </button>
      </div>
    </Dialog>
  );
}
