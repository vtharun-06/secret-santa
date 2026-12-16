import { describe, expect, it } from "vitest";
import {
  Assignment,
  Exclusions,
  draw,
  exclusionChoices,
  isFeasible,
  isValidAssignment,
  repair,
  validateNames,
  normalizeName,
  MAX_PARTICIPANTS,
} from "@/lib/draw";

const people = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const noEx = (ids: string[]): Exclusions => Object.fromEntries(ids.map((i) => [i, []]));

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe("basic draw rules", () => {
  it.each([3, 4, 5, 7, 10, 25, 50, 100])("n=%i: everyone gives once, receives once, never themselves (200 runs)", (n) => {
    const ids = people(n);
    for (let run = 0; run < 200; run++) {
      const r = draw(ids, noEx(ids));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(isValidAssignment(ids, noEx(ids), r.assignment)).toBe(true);
      for (const g of ids) expect(r.assignment[g]).not.toBe(g);
      expect(new Set(Object.values(r.assignment)).size).toBe(n);
    }
  });

  it("refuses fewer than 3 people", () => {
    expect(draw([], {})).toEqual({ ok: false, reason: "too_few" });
    expect(draw(["a"], {})).toEqual({ ok: false, reason: "too_few" });
    expect(draw(["a", "b"], {})).toEqual({ ok: false, reason: "too_few" });
  });

  it("refuses more than the maximum", () => {
    const ids = people(MAX_PARTICIPANTS + 1);
    expect(draw(ids, noEx(ids))).toEqual({ ok: false, reason: "too_many" });
  });

  it("3 people: only the two 3-cycles are possible, and both occur", () => {
    const ids = people(3);
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const r = draw(ids, noEx(ids));
      if (!r.ok) throw new Error("draw failed");
      seen.add(ids.map((g) => r.assignment[g]).join(","));
    }
    expect([...seen].sort()).toEqual(["p1,p2,p0", "p2,p0,p1"].sort());
  });

  it("4 people: all 9 derangements show up and are roughly uniform", () => {
    const ids = people(4);
    const counts = new Map<string, number>();
    const N = 9000;
    for (let i = 0; i < N; i++) {
      const r = draw(ids, noEx(ids));
      if (!r.ok) throw new Error("draw failed");
      const k = ids.map((g) => r.assignment[g]).join(",");
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    expect(counts.size).toBe(9);
    for (const c of counts.values()) {
      expect(c).toBeGreaterThan(N / 9 * 0.8);
      expect(c).toBeLessThan(N / 9 * 1.2);
    }
  });

  it("allows mutual pairs (A gives to B and B gives to A) in groups of 4+", () => {
    const ids = people(4);
    let mutual = false;
    for (let i = 0; i < 300 && !mutual; i++) {
      const r = draw(ids, noEx(ids));
      if (r.ok && r.assignment[r.assignment.p0] === "p0") mutual = true;
    }
    expect(mutual).toBe(true);
  });
});

describe("exclusions", () => {
  it("are always respected (couples excluded both ways)", () => {
    const ids = people(6);
    const ex: Exclusions = { ...noEx(ids), p0: ["p1"], p1: ["p0"], p2: ["p3"], p3: ["p2"], p4: ["p5"], p5: ["p4"] };
    for (let i = 0; i < 500; i++) {
      const r = draw(ids, ex);
      if (!r.ok) throw new Error("draw failed");
      expect(isValidAssignment(ids, ex, r.assignment)).toBe(true);
      expect(r.assignment.p0).not.toBe("p1");
      expect(r.assignment.p1).not.toBe("p0");
    }
  });

  it("one-way exclusion is only one-way", () => {
    const ids = people(3);
    const ex = { ...noEx(ids), p0: ["p1"] }; // p0 must give to p2 -> forces p0->p2->p1->p0
    for (let i = 0; i < 50; i++) {
      const r = draw(ids, ex);
      if (!r.ok) throw new Error();
      expect(r.assignment).toEqual({ p0: "p2", p2: "p1", p1: "p0" });
    }
  });

  it("forced single solution found even when random sampling would rarely hit it", () => {
    // Each person may only give to the next one: a single big cycle.
    const ids = people(30);
    const ex: Exclusions = {};
    ids.forEach((g, i) => (ex[g] = ids.filter((r, j) => j !== (i + 1) % ids.length && r !== g)));
    const r = draw(ids, ex);
    expect(r.ok).toBe(true);
    if (r.ok) ids.forEach((g, i) => expect(r.assignment[g]).toBe(ids[(i + 1) % ids.length]));
  });

  it("detects impossible setups", () => {
    const ids = people(3);
    // p0 excludes everyone else -> nobody to give to
    expect(isFeasible(ids, { ...noEx(ids), p0: ["p1", "p2"] })).toBe(false);
    expect(draw(ids, { ...noEx(ids), p0: ["p1", "p2"] })).toEqual({ ok: false, reason: "impossible" });
    // nobody may give to p2 -> p2 receives nothing
    expect(isFeasible(ids, { ...noEx(ids), p0: ["p2"], p1: ["p2"] })).toBe(false);
    // Hall violation: p0 and p1 can both only give to p2
    const ids4 = people(4);
    expect(isFeasible(ids4, { ...noEx(ids4), p0: ["p1", "p3"], p1: ["p0", "p3"] })).toBe(false);
  });

  it("3 people with one exclusion each, in a consistent direction, is feasible", () => {
    const ids = people(3);
    expect(isFeasible(ids, { p0: ["p2"], p1: ["p0"], p2: ["p1"] })).toBe(true);
    expect(isFeasible(ids, { p0: ["p1"], p1: ["p2"], p2: ["p0"] })).toBe(true);
    expect(isFeasible(ids, { p0: ["p1"], p1: ["p0"], p2: [] })).toBe(false);
  });

  it("the picker only offers exclusions that keep the draw possible", () => {
    const ids = people(4);
    const ex = { ...noEx(ids), p0: ["p1"] };
    const choices = exclusionChoices(ids, ex, "p0");
    expect(choices.p1).toBe(true); // already ticked, can untick
    // p0 can still give to p2 or p3; ticking one more leaves one option, still feasible
    for (const [r, ok] of Object.entries(choices)) {
      const next = { ...ex, p0: ex.p0.includes(r) ? ex.p0 : [...ex.p0, r] };
      expect(ok).toBe(isFeasible(ids, next));
    }
    // after p0 excludes p1 and p2, p0 has no more legal ticks
    const ex2 = { ...noEx(ids), p0: ["p1", "p2"] };
    expect(exclusionChoices(ids, ex2, "p0").p3).toBe(false);
  });
});

describe("avoiding last year's pairs", () => {
  it("never repeats a previous pair when avoidable", () => {
    const ids = people(6);
    const previous: Assignment = { p0: "p1", p1: "p2", p2: "p3", p3: "p4", p4: "p5", p5: "p0" };
    for (let i = 0; i < 300; i++) {
      const r = draw(ids, noEx(ids), { previous });
      if (!r.ok) throw new Error();
      expect(r.repeatsAvoided).toBe(true);
      for (const g of ids) expect(r.assignment[g]).not.toBe(previous[g]);
    }
  });

  it("minimises repeats when they can't all be avoided (3 people)", () => {
    const ids = people(3);
    const previous: Assignment = { p0: "p1", p1: "p2", p2: "p0" };
    // only other 3-cycle is the reverse, which has 0 repeats
    const r = draw(ids, noEx(ids), { previous });
    expect(r.ok && r.repeatCount).toBe(0);
    // add an exclusion that forbids the reverse cycle -> one repeat cycle forced (all 3 repeat)
    const r2 = draw(ids, { ...noEx(ids), p0: ["p2"] }, { previous });
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.repeatsAvoided).toBe(false);
      expect(r2.repeatCount).toBe(3);
    }
  });
});

describe("repair after changes", () => {
  const base = () => {
    const ids = people(6);
    const r = draw(ids, noEx(ids), { rng: seeded(1) });
    if (!r.ok) throw new Error();
    return { ids, a: r.assignment };
  };

  it("adding a person changes exactly 1 existing pair (plus the newcomer)", () => {
    for (let s = 0; s < 100; s++) {
      const { ids, a } = base();
      const ids2 = [...ids, "new"];
      const r = repair(ids2, noEx(ids2), a, { rng: seeded(s) });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(isValidAssignment(ids2, noEx(ids2), r.assignment)).toBe(true);
      expect(r.changedGivers).toContain("new");
      expect(r.changedGivers.length).toBe(2);
    }
  });

  it("removing a person changes exactly 1 pair (whoever drew them)", () => {
    const { ids, a } = base();
    const removed = "p3";
    const drewRemoved = Object.keys(a).find((g) => a[g] === removed)!;
    const ids2 = ids.filter((i) => i !== removed);
    const current = { ...a };
    delete current[removed];
    delete current[drewRemoved];
    const r = repair(ids2, noEx(ids2), current);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(isValidAssignment(ids2, noEx(ids2), r.assignment)).toBe(true);
    // If the removed person's drawer can take over the removed person's receiver, only 1 change
    if (a[removed] !== drewRemoved) expect(r.changedGivers).toEqual([drewRemoved]);
    else expect(r.changedGivers.length).toBeLessThanOrEqual(3);
  });

  it("adding an exclusion that breaks one pair re-fits with few changes", () => {
    const { ids, a } = base();
    const ex = { ...noEx(ids), p0: [a.p0] };
    const r = repair(ids, ex, a);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(isValidAssignment(ids, ex, r.assignment)).toBe(true);
    expect(r.changedGivers).toContain("p0");
    expect(r.changedGivers.length).toBeLessThanOrEqual(3);
  });

  it("no change needed -> nothing changes", () => {
    const { ids, a } = base();
    const r = repair(ids, noEx(ids), a);
    expect(r.ok && r.changedGivers).toEqual([]);
  });

  it("reports impossible and too-few cases", () => {
    const { ids, a } = base();
    expect(repair(ids, { ...noEx(ids), p0: ids.filter((x) => x !== "p0") }, a)).toEqual({ ok: false, reason: "impossible" });
    expect(repair(["p0", "p1"], noEx(["p0", "p1"]), {}).ok).toBe(false);
  });
});

describe("names", () => {
  it("rejects empty, too long and case-insensitive duplicates", () => {
    expect(validateNames(["Alex", "alex"])).toEqual({ 1: "duplicate" });
    expect(validateNames(["Alex", "  ALEX  "])).toEqual({ 1: "duplicate" });
    expect(validateNames(["Alex", "Al ex"])).toEqual({});
    expect(validateNames(["", "  "])).toEqual({ 0: "empty", 1: "empty" });
    expect(validateNames(["x".repeat(41)])).toEqual({ 0: "too_long" });
    expect(validateNames(["Zoë", "Zoë"])).toEqual({ 1: "duplicate" }); // same name, different unicode forms
  });

  it("normalises spaces", () => {
    expect(normalizeName("  Mary   Jane ")).toBe("Mary Jane");
  });
});
