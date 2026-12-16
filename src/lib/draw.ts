/**
 * Draw engine: pure functions, no I/O.
 *
 * An assignment maps each giver id to the receiver id they drew.
 * Rules enforced everywhere:
 *  - nobody draws themselves
 *  - a giver never draws someone on their exclusion list
 *  - every person is drawn by exactly one giver (a permutation)
 */

export type Id = string;
export type Exclusions = Record<Id, Id[]>;
export type Assignment = Record<Id, Id>;
export type Rng = () => number;

export const MIN_PARTICIPANTS = 3;
export const MAX_PARTICIPANTS = 100;

export function secureRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 0x100000000;
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function isAllowed(giver: Id, receiver: Id, excludes: Exclusions): boolean {
  if (giver === receiver) return false;
  return !(excludes[giver] ?? []).includes(receiver);
}

/**
 * Maximum bipartite matching (Kuhn). Returns size of the matching.
 * `fixed` lets callers pin some giver->receiver pairs.
 */
function maxMatching(
  givers: Id[],
  receivers: Id[],
  allowed: (g: Id, r: Id) => boolean,
): number {
  const matchOfReceiver = new Map<Id, Id>();
  const tryAssign = (g: Id, seen: Set<Id>): boolean => {
    for (const r of receivers) {
      if (seen.has(r) || !allowed(g, r)) continue;
      seen.add(r);
      const other = matchOfReceiver.get(r);
      if (other === undefined || tryAssign(other, seen)) {
        matchOfReceiver.set(r, g);
        return true;
      }
    }
    return false;
  };
  let size = 0;
  for (const g of givers) if (tryAssign(g, new Set())) size++;
  return size;
}

/** True when at least one valid assignment exists for these people and exclusions. */
export function isFeasible(ids: Id[], excludes: Exclusions): boolean {
  if (ids.length < 2) return false;
  return maxMatching(ids, ids, (g, r) => isAllowed(g, r, excludes)) === ids.length;
}

export function isValidAssignment(ids: Id[], excludes: Exclusions, a: Assignment): boolean {
  const givers = Object.keys(a);
  if (givers.length !== ids.length) return false;
  const idSet = new Set(ids);
  const received = new Set<Id>();
  for (const g of ids) {
    const r = a[g];
    if (r === undefined || !idSet.has(r) || received.has(r)) return false;
    if (!isAllowed(g, r, excludes)) return false;
    received.add(r);
  }
  return true;
}

/**
 * Hungarian algorithm (min-cost perfect assignment) on an n x n matrix.
 * Returns col index chosen for each row.
 */
function hungarian(cost: number[][]): number[] {
  const n = cost.length;
  const INF = Number.POSITIVE_INFINITY;
  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);
  const way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(INF);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const result = new Array(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j] > 0) result[p[j] - 1] = j - 1;
  return result;
}

const FORBIDDEN = 1e9;

/** Min-cost valid assignment. pairCost returns the cost of using g->r (only called for allowed pairs). */
function minCostAssignment(
  ids: Id[],
  excludes: Exclusions,
  pairCost: (g: Id, r: Id) => number,
): Assignment | null {
  if (!isFeasible(ids, excludes)) return null;
  const cost = ids.map((g) => ids.map((r) => (isAllowed(g, r, excludes) ? pairCost(g, r) : FORBIDDEN)));
  const cols = hungarian(cost);
  const a: Assignment = {};
  ids.forEach((g, i) => (a[g] = ids[cols[i]]));
  return isValidAssignment(ids, excludes, a) ? a : null;
}

export type DrawResult =
  | { ok: true; assignment: Assignment; repeatsAvoided: boolean; repeatCount: number }
  | { ok: false; reason: "too_few" | "too_many" | "impossible" };

/**
 * Random draw. `previous` (e.g. last year's pairs) is avoided when possible;
 * if it can't be fully avoided, the number of repeats is minimised and reported.
 */
export function draw(
  ids: Id[],
  excludes: Exclusions,
  opts: { rng?: Rng; previous?: Assignment } = {},
): DrawResult {
  const rng = opts.rng ?? secureRandom;
  if (ids.length < MIN_PARTICIPANTS) return { ok: false, reason: "too_few" };
  if (ids.length > MAX_PARTICIPANTS) return { ok: false, reason: "too_many" };
  if (!isFeasible(ids, excludes)) return { ok: false, reason: "impossible" };

  const previous = opts.previous ?? {};
  const hardExcludes: Exclusions = {};
  for (const g of ids) {
    hardExcludes[g] = [...(excludes[g] ?? [])];
    if (previous[g] && ids.includes(previous[g])) hardExcludes[g].push(previous[g]);
  }
  const hasPrevious = Object.keys(previous).length > 0;

  if (!hasPrevious || isFeasible(ids, hardExcludes)) {
    const rules = hasPrevious ? hardExcludes : excludes;
    return {
      ok: true,
      assignment: randomValidAssignment(ids, rules, rng),
      repeatsAvoided: hasPrevious,
      repeatCount: 0,
    };
  }

  // Can't avoid every repeat: minimise them, randomising ties.
  const a = minCostAssignment(ids, excludes, (g, r) => (previous[g] === r ? 1 : 0) + rng() * 1e-3)!;
  const repeatCount = ids.filter((g) => previous[g] === a[g]).length;
  return { ok: true, assignment: a, repeatsAvoided: false, repeatCount };
}

/** Uniformly random valid assignment via rejection sampling, with a constructive fallback. Assumes feasible. */
function randomValidAssignment(ids: Id[], excludes: Exclusions, rng: Rng): Assignment {
  for (let attempt = 0; attempt < 3000; attempt++) {
    const perm = shuffle(ids, rng);
    const a: Assignment = {};
    let ok = true;
    for (let i = 0; i < ids.length; i++) {
      if (!isAllowed(ids[i], perm[i], excludes)) {
        ok = false;
        break;
      }
      a[ids[i]] = perm[i];
    }
    if (ok) return a;
  }
  // Heavily constrained: build pair by pair, only keeping choices that leave a completion possible.
  const a: Assignment = {};
  const givers = shuffle(ids, rng);
  const taken = new Set<Id>();
  for (let i = 0; i < givers.length; i++) {
    const g = givers[i];
    for (const r of shuffle(ids, rng)) {
      if (taken.has(r) || !isAllowed(g, r, excludes)) continue;
      const restG = givers.slice(i + 1);
      const restR = ids.filter((x) => !taken.has(x) && x !== r);
      if (maxMatching(restG, restR, (x, y) => isAllowed(x, y, excludes)) === restG.length) {
        a[g] = r;
        taken.add(r);
        break;
      }
    }
  }
  return a;
}

export type RepairResult =
  | { ok: true; assignment: Assignment; changedGivers: Id[] }
  | { ok: false; reason: "too_few" | "too_many" | "impossible" };

/**
 * After the draw, the group changed (people added/removed, exclusions edited).
 * Produce a valid assignment that keeps as many existing pairs as possible.
 * `changedGivers` lists everyone whose drawn name is new (including newcomers).
 */
export function repair(ids: Id[], excludes: Exclusions, current: Assignment, opts: { rng?: Rng } = {}): RepairResult {
  const rng = opts.rng ?? secureRandom;
  if (ids.length < MIN_PARTICIPANTS) return { ok: false, reason: "too_few" };
  if (ids.length > MAX_PARTICIPANTS) return { ok: false, reason: "too_many" };
  if (isValidAssignment(ids, excludes, pickAssignment(current, ids))) {
    return { ok: true, assignment: pickAssignment(current, ids), changedGivers: [] };
  }
  const a = minCostAssignment(ids, excludes, (g, r) => (current[g] === r ? 0 : 1 + rng() * 1e-3));
  if (!a) return { ok: false, reason: "impossible" };
  return { ok: true, assignment: a, changedGivers: ids.filter((g) => current[g] !== a[g]) };
}

function pickAssignment(a: Assignment, ids: Id[]): Assignment {
  const out: Assignment = {};
  for (const g of ids) if (a[g] !== undefined) out[g] = a[g];
  return out;
}

/**
 * For the exclusions picker: for giver g, which receivers could still be ticked
 * without making the draw impossible. Already-ticked ones are always allowed (unticking is always safe).
 */
export function exclusionChoices(ids: Id[], excludes: Exclusions, giver: Id): Record<Id, boolean> {
  const out: Record<Id, boolean> = {};
  for (const r of ids) {
    if (r === giver) continue;
    const current = excludes[giver] ?? [];
    if (current.includes(r)) {
      out[r] = true;
      continue;
    }
    out[r] = isFeasible(ids, { ...excludes, [giver]: [...current, r] });
  }
  return out;
}

// ---------- names ----------

export const MAX_NAME_LENGTH = 40;

export function normalizeName(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function nameKey(name: string): string {
  return normalizeName(name).toLocaleLowerCase();
}

export type NameError = "empty" | "too_long" | "duplicate";

/** Validate a list of names; returns per-index errors (empty object if all fine). */
export function validateNames(names: string[]): Record<number, NameError> {
  const errors: Record<number, NameError> = {};
  const seen = new Set<string>();
  names.forEach((raw, i) => {
    const n = normalizeName(raw);
    if (!n) errors[i] = "empty";
    else if (n.length > MAX_NAME_LENGTH) errors[i] = "too_long";
    else if (seen.has(nameKey(n))) errors[i] = "duplicate";
    seen.add(nameKey(n));
  });
  return errors;
}
