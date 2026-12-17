import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getRedis, keyPrefix } from "./redis";
import {
  Assignment,
  Exclusions,
  Id,
  MAX_PARTICIPANTS,
  MIN_PARTICIPANTS,
  draw,
  exclusionChoices,
  isFeasible,
  nameKey,
  normalizeName,
  repair,
  validateNames,
  MAX_NAME_LENGTH,
} from "./draw";

// ---------- types ----------

export const OCCASIONS = [
  "Secret Santa",
  "Christmas",
  "New Year's Eve",
  "Diwali",
  "Office party",
  "Birthday",
  "Other",
] as const;
export type Occasion = (typeof OCCASIONS)[number];

export interface WishItem {
  id: string;
  text: string;
  url: string | null;
}

export interface Participant {
  id: Id;
  name: string;
  token: string;
  isOrganizer: boolean;
  claimed: boolean;
  joinedAt: number | null;
  lastSeenAt: number | null;
  viewedResultAt: number | null;
  resultChangedAt: number | null;
  wishlist: WishItem[];
}

export interface Question {
  id: string;
  giverId: Id;
  receiverId: Id;
  text: string;
  answer: string | null;
  askedAt: number;
  answeredAt: number | null;
}

export interface Group {
  id: string;
  inviteCode: string;
  adminToken: string;
  name: string;
  occasion: Occasion;
  date: string | null;
  budget: number | null;
  message: string;
  organizerName: string;
  status: "open" | "drawn";
  drawnAt: number | null;
  revealAt: number | null;
  participants: Participant[];
  excludes: Exclusions;
  assignment: Assignment;
  /** Pairs to avoid (from last year's group), keyed by this group's participant ids. */
  previous: Assignment;
  questions: Question[];
  createdAt: number;
  updatedAt: number;
  /** scrypt hash of the organiser PIN ("salt:hash", hex). null only for groups made before PINs existed. */
  pinHash?: string | null;
  pinFails?: number;
  pinLockedUntil?: number | null;
}

type TokenRef =
  | { kind: "admin"; groupId: string }
  | { kind: "invite"; groupId: string }
  | { kind: "participant"; groupId: string; participantId: Id };

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// ---------- limits ----------

export const LIMITS = {
  groupName: 60,
  message: 500,
  wishItems: 30,
  wishText: 200,
  url: 500,
  question: 300,
  answer: 500,
  maxBudget: 10_000_000,
};

const TTL_SECONDS = 400 * 24 * 3600;
const WATCHING_WINDOW_MS = 15_000;
export const MAX_REVEAL_DELAY_SECONDS = 600;

// ---------- storage ----------

const newToken = (bytes = 18) => randomBytes(bytes).toString("base64url");
const gKey = (id: string) => `${keyPrefix()}group:${id}`;
const tKey = (t: string) => `${keyPrefix()}token:${t}`;

async function resolveToken<K extends TokenRef["kind"]>(token: string, kind: K): Promise<Extract<TokenRef, { kind: K }>> {
  if (!token || token.length > 64 || !/^[A-Za-z0-9_-]+$/.test(token)) throw notFound();
  const raw = await getRedis().get(tKey(token));
  if (!raw) throw notFound();
  const ref = JSON.parse(raw) as TokenRef;
  if (ref.kind !== kind) throw notFound();
  return ref as Extract<TokenRef, { kind: K }>;
}

function notFound() {
  return new AppError(404, "not_found", "This link doesn't work. It may have been deleted or mistyped.");
}

async function loadGroup(id: string): Promise<Group> {
  const raw = await getRedis().get(gKey(id));
  if (!raw) throw notFound();
  return JSON.parse(raw) as Group;
}

const RELEASE_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/**
 * Read-modify-write of one group under a short per-group lock.
 * (A lock rather than WATCH, because WATCH is per-connection and serverless
 * functions share one connection across concurrent requests.)
 */
async function mutate<T>(groupId: string, fn: (g: Group) => T | Promise<T>): Promise<{ group: Group; result: T }> {
  const redis = getRedis();
  const lockKey = `${keyPrefix()}lock:${groupId}`;
  const lockVal = newToken(9);
  const deadline = Date.now() + 8000;
  while ((await redis.set(lockKey, lockVal, "PX", 5000, "NX")) !== "OK") {
    if (Date.now() > deadline) throw new AppError(409, "busy", "Lots of changes are happening at once. Please try again.");
    await new Promise((r) => setTimeout(r, 10 + Math.random() * 30));
  }
  try {
    const raw = await redis.get(gKey(groupId));
    if (!raw) throw notFound();
    const group = JSON.parse(raw) as Group;
    const result = await fn(group);
    group.updatedAt = Date.now();
    await redis.set(gKey(groupId), JSON.stringify(group), "EX", TTL_SECONDS);
    return { group, result };
  } finally {
    await redis.eval(RELEASE_LOCK, 1, lockKey, lockVal);
  }
}

// ---------- validation helpers ----------

function cleanName(raw: unknown): string {
  if (typeof raw !== "string") throw new AppError(400, "invalid_name", "Please enter a name.");
  const n = normalizeName(raw);
  if (!n) throw new AppError(400, "invalid_name", "Please enter a name.");
  if (n.length > MAX_NAME_LENGTH) throw new AppError(400, "invalid_name", `Names can be at most ${MAX_NAME_LENGTH} characters.`);
  return n;
}

function assertUniqueName(g: Group, name: string, exceptId?: Id) {
  const k = nameKey(name);
  if (g.participants.some((p) => p.id !== exceptId && nameKey(p.name) === k)) {
    throw new AppError(400, "duplicate_name", `${name} has already been added.`);
  }
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function cleanDate(raw: unknown, allowPast: boolean): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new AppError(400, "invalid_date", "Please choose a valid date.");
  const d = new Date(raw + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) throw new AppError(400, "invalid_date", "Please choose a valid date.");
  // Allow one day of slack for time zones ahead of UTC.
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (!allowPast && raw < yesterday) throw new AppError(400, "invalid_date", "The date can't be in the past.");
  return raw;
}

function cleanBudget(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "string" ? Number(raw.replace(/[,₹\s]/g, "")) : raw;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > LIMITS.maxBudget) {
    throw new AppError(400, "invalid_budget", "The budget must be a whole number of rupees between ₹1 and ₹1,00,00,000.");
  }
  return n;
}

function cleanText(raw: unknown, max: number, field: string, required = false): string {
  if (raw === null || raw === undefined) raw = "";
  if (typeof raw !== "string") throw new AppError(400, "invalid_" + field, `Invalid ${field}.`);
  const t = raw.trim();
  if (required && !t) throw new AppError(400, "invalid_" + field, `Please enter a ${field}.`);
  if (t.length > max) throw new AppError(400, "invalid_" + field, `The ${field} can be at most ${max} characters.`);
  return t;
}

function cleanOccasion(raw: unknown): Occasion {
  if (raw === undefined || raw === null || raw === "") return "Secret Santa";
  if (typeof raw !== "string" || !(OCCASIONS as readonly string[]).includes(raw)) {
    throw new AppError(400, "invalid_occasion", "Please choose an occasion.");
  }
  return raw as Occasion;
}

function cleanUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") throw new AppError(400, "invalid_url", "Invalid link.");
  const s = raw.trim();
  if (!s) return null;
  if (s.length > LIMITS.url) throw new AppError(400, "invalid_url", "That link is too long.");
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
    if (!u.hostname.includes(".")) throw new Error();
    return u.toString();
  } catch {
    throw new AppError(400, "invalid_url", "That doesn't look like a web link.");
  }
}

function newParticipant(name: string, isOrganizer: boolean, claimed: boolean): Participant {
  return {
    id: newToken(6),
    name,
    token: newToken(),
    isOrganizer,
    claimed,
    joinedAt: claimed ? Date.now() : null,
    lastSeenAt: null,
    viewedResultAt: null,
    resultChangedAt: null,
    wishlist: [],
  };
}

function ids(g: Group): Id[] {
  return g.participants.map((p) => p.id);
}

function findParticipant(g: Group, id: unknown): Participant {
  const p = typeof id === "string" ? g.participants.find((x) => x.id === id) : undefined;
  if (!p) throw new AppError(404, "no_participant", "That person isn't in this group.");
  return p;
}

function cleanExcludes(g: Group, raw: unknown): Exclusions {
  if (!raw || typeof raw !== "object") throw new AppError(400, "invalid_exclusions", "Invalid exclusions.");
  const all = new Set(ids(g));
  const out: Exclusions = {};
  for (const id of all) out[id] = [];
  for (const [giver, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!all.has(giver)) throw new AppError(400, "invalid_exclusions", "Exclusions mention someone who isn't in the group.");
    if (!Array.isArray(list)) throw new AppError(400, "invalid_exclusions", "Invalid exclusions.");
    for (const r of list) {
      if (typeof r !== "string" || !all.has(r)) throw new AppError(400, "invalid_exclusions", "Exclusions mention someone who isn't in the group.");
      if (r === giver) continue; // drawing yourself is always excluded anyway
      if (!out[giver].includes(r)) out[giver].push(r);
    }
  }
  return out;
}

/** Group-size-aware feasibility check, with a helpful message. */
function assertDrawable(g: Group) {
  const n = g.participants.length;
  if (n < MIN_PARTICIPANTS) throw new AppError(400, "too_few", `You need at least ${MIN_PARTICIPANTS} people to draw names.`);
  if (n > MAX_PARTICIPANTS) throw new AppError(400, "too_many", `A group can have at most ${MAX_PARTICIPANTS} people.`);
  if (!isFeasible(ids(g), g.excludes)) {
    throw new AppError(400, "impossible", "With these exclusions nobody can be matched for everyone. Remove some exclusions and try again.");
  }
}

/** Re-fit the draw after the group changed; keeps as many pairs as possible. */
function applyRepair(g: Group): Id[] {
  if (g.status !== "drawn") return [];
  const r = repair(ids(g), g.excludes, g.assignment);
  if (!r.ok) {
    if (r.reason === "too_few") throw new AppError(400, "too_few", `A drawn group needs at least ${MIN_PARTICIPANTS} people.`);
    if (r.reason === "too_many") throw new AppError(400, "too_many", `A group can have at most ${MAX_PARTICIPANTS} people.`);
    throw new AppError(400, "impossible", "That change would make it impossible for everyone to have someone to give to.");
  }
  g.assignment = r.assignment;
  const now = Date.now();
  for (const pid of r.changedGivers) {
    const p = g.participants.find((x) => x.id === pid)!;
    if (p.viewedResultAt) p.resultChangedAt = now;
  }
  pruneQuestions(g);
  return r.changedGivers;
}

/** Questions belong to a giver->receiver pair; drop any whose pair no longer exists. */
function pruneQuestions(g: Group) {
  g.questions = g.questions.filter((q) => g.assignment[q.giverId] === q.receiverId);
}

// ---------- create ----------

export interface CreateInput {
  organizerName: unknown;
  includeOrganizer?: unknown;
  names: unknown; // other participants
  excludesByName?: unknown; // { giverName: [receiverName] }
  occasion?: unknown;
  name?: unknown;
  date?: unknown;
  budget?: unknown;
  message?: unknown;
  pin?: unknown;
}

export async function createGroup(
  input: CreateInput,
  internal: { previousFromAdminToken?: string; pinHash?: string | null } = {},
): Promise<{ adminToken: string; groupId: string; adminSession: string }> {
  const organizerName = cleanName(input.organizerName);
  const pinHash = internal.pinHash ?? hashPin(cleanPin(input.pin));
  const includeOrganizer = input.includeOrganizer !== false;
  if (input.names !== undefined && !Array.isArray(input.names)) throw new AppError(400, "invalid_names", "Invalid names.");
  const others = ((input.names as unknown[]) ?? []).filter((n) => typeof n === "string" && normalizeName(n) !== "") as string[];
  const all = includeOrganizer ? [organizerName, ...others] : others;
  const nameErrors = validateNames(all);
  const firstErr = Object.entries(nameErrors)[0];
  if (firstErr) {
    const [i, err] = firstErr;
    const n = normalizeName(all[Number(i)]);
    if (err === "duplicate") throw new AppError(400, "duplicate_name", `${n} has already been added.`);
    if (err === "too_long") throw new AppError(400, "invalid_name", `Names can be at most ${MAX_NAME_LENGTH} characters.`);
    throw new AppError(400, "invalid_name", "Please enter a name.");
  }
  if (all.length > MAX_PARTICIPANTS) throw new AppError(400, "too_many", `A group can have at most ${MAX_PARTICIPANTS} people.`);

  const now = Date.now();
  const occasion = cleanOccasion(input.occasion);
  const groupName = cleanText(input.name, LIMITS.groupName, "group name") || `${occasion} ${new Date().getFullYear()}`;
  const g: Group = {
    id: newToken(9),
    inviteCode: newToken(9),
    adminToken: newToken(),
    name: groupName,
    occasion,
    date: cleanDate(input.date, false),
    budget: cleanBudget(input.budget),
    message: cleanText(input.message, LIMITS.message, "message"),
    organizerName,
    status: "open",
    drawnAt: null,
    revealAt: null,
    participants: all.map((n, i) => newParticipant(normalizeName(n), includeOrganizer && i === 0, includeOrganizer && i === 0)),
    excludes: {},
    assignment: {},
    previous: {},
    questions: [],
    createdAt: now,
    updatedAt: now,
    pinHash,
    pinFails: 0,
    pinLockedUntil: null,
  };
  for (const p of g.participants) g.excludes[p.id] = [];

  if (input.excludesByName) {
    const byName = new Map(g.participants.map((p) => [nameKey(p.name), p.id]));
    const raw: Record<string, string[]> = {};
    if (typeof input.excludesByName !== "object") throw new AppError(400, "invalid_exclusions", "Invalid exclusions.");
    for (const [giverName, list] of Object.entries(input.excludesByName as Record<string, unknown>)) {
      const gid = byName.get(nameKey(giverName));
      if (!gid || !Array.isArray(list)) throw new AppError(400, "invalid_exclusions", "Exclusions mention someone who isn't in the group.");
      raw[gid] = list.map((n) => {
        const rid = typeof n === "string" ? byName.get(nameKey(n)) : undefined;
        if (!rid) throw new AppError(400, "invalid_exclusions", "Exclusions mention someone who isn't in the group.");
        return rid;
      });
    }
    g.excludes = cleanExcludes(g, raw);
    if (g.participants.length >= MIN_PARTICIPANTS && !isFeasible(ids(g), g.excludes)) {
      throw new AppError(400, "impossible", "With these exclusions nobody can be matched for everyone. Remove some exclusions and try again.");
    }
  }

  if (internal.previousFromAdminToken) {
    const prev = await loadGroup((await resolveToken(internal.previousFromAdminToken, "admin")).groupId);
    g.previous = mapPrevious(prev, g);
  }

  const redis = getRedis();
  const multi = redis.multi().set(gKey(g.id), JSON.stringify(g), "EX", TTL_SECONDS);
  multi.set(tKey(g.adminToken), JSON.stringify({ kind: "admin", groupId: g.id } satisfies TokenRef), "EX", TTL_SECONDS);
  multi.set(tKey(g.inviteCode), JSON.stringify({ kind: "invite", groupId: g.id } satisfies TokenRef), "EX", TTL_SECONDS);
  for (const p of g.participants) {
    multi.set(tKey(p.token), JSON.stringify({ kind: "participant", groupId: g.id, participantId: p.id } satisfies TokenRef), "EX", TTL_SECONDS);
  }
  await multi.exec();
  return { adminToken: g.adminToken, groupId: g.id, adminSession: await newAdminSession(g.id) };
}

// ---------- organiser PIN ----------

export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MS = 10 * 60 * 1000;
const SESSION_TTL_SECONDS = 30 * 24 * 3600;
const sKey = (s: string) => `${keyPrefix()}adminsess:${s}`;

function cleanPin(raw: unknown): string {
  const pin = typeof raw === "number" ? String(raw) : raw;
  if (typeof pin !== "string" || !/^\d{4,8}$/.test(pin)) {
    throw new AppError(400, "invalid_pin", "The PIN must be 4 to 8 digits.");
  }
  return pin;
}

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(pin, salt, 32).toString("hex")}`;
}

function pinMatches(pin: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

async function newAdminSession(groupId: string): Promise<string> {
  const s = newToken(24);
  await getRedis().set(sKey(s), groupId, "EX", SESSION_TTL_SECONDS);
  return s;
}

/** Resolves the admin link and checks the PIN session. Throws 401 when the PIN is needed. */
async function requireAdmin(token: string, session: string | null | undefined): Promise<{ groupId: string }> {
  const ref = await resolveToken(token, "admin");
  if (session && session.length <= 64 && /^[A-Za-z0-9_-]+$/.test(session)) {
    const gid = await getRedis().get(sKey(session));
    if (gid === ref.groupId) return ref;
  }
  const g = await loadGroup(ref.groupId);
  if (!g.pinHash) throw new AppError(401, "pin_not_set", "Set an organiser PIN to protect this page.");
  throw new AppError(401, "pin_required", "Enter the organiser PIN.");
}

export interface AdminGate {
  groupName: string;
  hasPin: boolean;
  lockedForSeconds: number;
}

/** What the PIN screen needs, without revealing anything else about the group. */
export async function getAdminGate(token: string): Promise<AdminGate> {
  const g = await loadGroup((await resolveToken(token, "admin")).groupId);
  const locked = g.pinLockedUntil && g.pinLockedUntil > Date.now() ? Math.ceil((g.pinLockedUntil - Date.now()) / 1000) : 0;
  return { groupName: g.name, hasPin: !!g.pinHash, lockedForSeconds: locked };
}

/** Check the PIN (or set it for an old group that has none) and start an organiser session. */
export async function unlockAdmin(token: string, body: { pin?: unknown }): Promise<{ adminSession: string }> {
  const ref = await resolveToken(token, "admin");
  const pin = cleanPin(body?.pin);
  const { result } = await mutate(ref.groupId, (g) => {
    const now = Date.now();
    if (!g.pinHash) {
      g.pinHash = hashPin(pin);
      return "ok" as const;
    }
    if (g.pinLockedUntil && g.pinLockedUntil > now) return "locked" as const;
    if (pinMatches(pin, g.pinHash)) {
      g.pinFails = 0;
      g.pinLockedUntil = null;
      return "ok" as const;
    }
    g.pinFails = (g.pinFails ?? 0) + 1;
    if (g.pinFails >= PIN_MAX_FAILS) {
      g.pinFails = 0;
      g.pinLockedUntil = now + PIN_LOCK_MS;
      return "locked" as const;
    }
    return { wrong: PIN_MAX_FAILS - g.pinFails };
  });
  if (result === "locked") throw new AppError(429, "pin_locked", "Too many wrong PINs. Try again in 10 minutes.");
  if (result !== "ok") {
    throw new AppError(401, "wrong_pin", `Wrong PIN. ${result.wrong} ${result.wrong === 1 ? "try" : "tries"} left before a 10-minute lock.`);
  }
  return { adminSession: await newAdminSession(ref.groupId) };
}

/** Carry last year's pairs over by matching names. */
function mapPrevious(prev: Group, next: Group): Assignment {
  if (prev.status !== "drawn") return {};
  const nextByName = new Map(next.participants.map((p) => [nameKey(p.name), p.id]));
  const prevName = new Map(prev.participants.map((p) => [p.id, nameKey(p.name)]));
  const out: Assignment = {};
  for (const [giver, receiver] of Object.entries(prev.assignment)) {
    const g = nextByName.get(prevName.get(giver) ?? "");
    const r = nextByName.get(prevName.get(receiver) ?? "");
    if (g && r) out[g] = r;
  }
  return out;
}

async function registerParticipantToken(groupId: string, p: Participant) {
  await getRedis().set(
    tKey(p.token),
    JSON.stringify({ kind: "participant", groupId, participantId: p.id } satisfies TokenRef),
    "EX",
    TTL_SECONDS,
  );
}

// ---------- organizer ----------

export interface AdminView {
  group: {
    id: string;
    name: string;
    occasion: Occasion;
    date: string | null;
    budget: number | null;
    message: string;
    organizerName: string;
    status: Group["status"];
    drawnAt: number | null;
    revealAt: number | null;
    inviteCode: string;
    reusesPreviousPairs: boolean;
  };
  participants: {
    id: Id;
    name: string;
    token: string;
    isOrganizer: boolean;
    claimed: boolean;
    viewedResult: boolean;
    resultChanged: boolean;
    wishCount: number;
    watching: boolean;
  }[];
  excludes: Exclusions;
  exclusionChoices: Record<Id, Record<Id, boolean>>;
  canDraw: boolean;
  cannotDrawReason: string | null;
  now: number;
}

export function toAdminView(g: Group): AdminView {
  const now = Date.now();
  let cannotDrawReason: string | null = null;
  try {
    assertDrawable(g);
  } catch (e) {
    cannotDrawReason = (e as Error).message;
  }
  const allIds = ids(g);
  return {
    group: {
      id: g.id,
      name: g.name,
      occasion: g.occasion,
      date: g.date,
      budget: g.budget,
      message: g.message,
      organizerName: g.organizerName,
      status: g.status,
      drawnAt: g.drawnAt,
      revealAt: g.revealAt,
      inviteCode: g.inviteCode,
      reusesPreviousPairs: Object.keys(g.previous).length > 0,
    },
    // Note: the assignment is deliberately never included.
    participants: g.participants.map((p) => ({
      id: p.id,
      name: p.name,
      token: p.token,
      isOrganizer: p.isOrganizer,
      claimed: p.claimed,
      viewedResult: p.viewedResultAt !== null,
      resultChanged: p.resultChangedAt !== null,
      wishCount: p.wishlist.length,
      watching: p.lastSeenAt !== null && now - p.lastSeenAt < WATCHING_WINDOW_MS,
    })),
    excludes: g.excludes,
    exclusionChoices: Object.fromEntries(allIds.map((id) => [id, exclusionChoices(allIds, g.excludes, id)])),
    canDraw: g.status === "open" && cannotDrawReason === null,
    cannotDrawReason: g.status === "open" ? cannotDrawReason : null,
    now,
  };
}

export async function getAdmin(token: string, session: string | null | undefined): Promise<AdminView> {
  const ref = await requireAdmin(token, session);
  return toAdminView(await loadGroup(ref.groupId));
}

export type AdminAction =
  | { action: "updateDetails"; name?: unknown; occasion?: unknown; date?: unknown; budget?: unknown; message?: unknown }
  | { action: "addParticipant"; name: unknown }
  | { action: "renameParticipant"; participantId: unknown; name: unknown }
  | { action: "removeParticipant"; participantId: unknown }
  | { action: "setExclusions"; excludes: unknown }
  | { action: "draw"; revealInSeconds?: unknown }
  | { action: "redraw"; revealInSeconds?: unknown }
  | { action: "copyForNextTime" }
  | { action: "changePin"; pin: unknown };

export interface AdminActionResult {
  view: AdminView;
  changedNames?: string[];
  newAdminToken?: string;
  newAdminSession?: string;
}

export async function adminAction(token: string, session: string | null | undefined, body: AdminAction): Promise<AdminActionResult> {
  const ref = await requireAdmin(token, session);
  if (!body || typeof body !== "object") throw new AppError(400, "invalid", "Invalid request.");

  if (body.action === "copyForNextTime") {
    const g = await loadGroup(ref.groupId);
    const organizer = g.participants.find((p) => p.isOrganizer);
    const created = await createGroup({
      organizerName: g.organizerName,
      includeOrganizer: !!organizer,
      names: g.participants.filter((p) => !p.isOrganizer).map((p) => p.name),
      excludesByName: Object.fromEntries(
        g.participants.map((p) => [p.name, (g.excludes[p.id] ?? []).map((r) => g.participants.find((x) => x.id === r)!.name)]),
      ),
      occasion: g.occasion,
      name: g.name.replace(/\b(20\d\d)\b/, (y) => String(Number(y) + 1)),
      budget: g.budget,
      message: g.message,
    }, { previousFromAdminToken: token, pinHash: g.pinHash ?? null });
    return { view: toAdminView(g), newAdminToken: created.adminToken, newAdminSession: created.adminSession };
  }

  const newTokens: Participant[] = [];
  const removedTokens: string[] = [];
  const { group, result } = await mutate(ref.groupId, (g): string[] => {
    switch (body.action) {
      case "changePin": {
        g.pinHash = hashPin(cleanPin(body.pin));
        g.pinFails = 0;
        g.pinLockedUntil = null;
        return [];
      }
      case "updateDetails": {
        if (body.name !== undefined) g.name = cleanText(body.name, LIMITS.groupName, "group name", true);
        if (body.occasion !== undefined) g.occasion = cleanOccasion(body.occasion);
        if (body.date !== undefined) g.date = body.date === g.date ? g.date : cleanDate(body.date, false);
        if (body.budget !== undefined) g.budget = cleanBudget(body.budget);
        if (body.message !== undefined) g.message = cleanText(body.message, LIMITS.message, "message");
        return [];
      }
      case "addParticipant": {
        const name = cleanName(body.name);
        assertUniqueName(g, name);
        if (g.participants.length >= MAX_PARTICIPANTS) throw new AppError(400, "too_many", `A group can have at most ${MAX_PARTICIPANTS} people.`);
        const p = newParticipant(name, false, false);
        g.participants.push(p);
        g.excludes[p.id] = [];
        newTokens.push(p);
        return applyRepair(g);
      }
      case "renameParticipant": {
        const p = findParticipant(g, body.participantId);
        const name = cleanName(body.name);
        assertUniqueName(g, name, p.id);
        p.name = name;
        if (p.isOrganizer) g.organizerName = name;
        return [];
      }
      case "removeParticipant": {
        const p = findParticipant(g, body.participantId);
        if (g.status === "drawn" && g.participants.length - 1 < MIN_PARTICIPANTS) {
          throw new AppError(400, "too_few", `A drawn group needs at least ${MIN_PARTICIPANTS} people, so nobody else can be removed.`);
        }
        g.participants = g.participants.filter((x) => x.id !== p.id);
        delete g.excludes[p.id];
        for (const k of Object.keys(g.excludes)) g.excludes[k] = g.excludes[k].filter((r) => r !== p.id);
        delete g.previous[p.id];
        for (const [k, v] of Object.entries(g.previous)) if (v === p.id) delete g.previous[k];
        if (g.status === "drawn") {
          // The person who drew them, and anyone they drew, need re-fitting.
          delete g.assignment[p.id];
          for (const [k, v] of Object.entries(g.assignment)) if (v === p.id) delete g.assignment[k];
        }
        g.questions = g.questions.filter((q) => q.giverId !== p.id && q.receiverId !== p.id);
        const changed = applyRepair(g);
        removedTokens.push(p.token);
        return changed;
      }
      case "setExclusions": {
        const next = cleanExcludes(g, body.excludes);
        const before = g.excludes;
        g.excludes = next;
        if (g.participants.length >= MIN_PARTICIPANTS && !isFeasible(ids(g), next)) {
          g.excludes = before;
          throw new AppError(400, "impossible", "With these exclusions nobody can be matched for everyone. Remove some exclusions and try again.");
        }
        return applyRepair(g);
      }
      case "draw":
      case "redraw": {
        if (body.action === "draw" && g.status === "drawn") throw new AppError(400, "already_drawn", "Names have already been drawn.");
        if (body.action === "redraw" && g.status !== "drawn") throw new AppError(400, "not_drawn", "Names haven't been drawn yet.");
        assertDrawable(g);
        const delay = body.revealInSeconds === undefined ? 0 : Number(body.revealInSeconds);
        if (!Number.isInteger(delay) || delay < 0 || delay > MAX_REVEAL_DELAY_SECONDS) {
          throw new AppError(400, "invalid_delay", "Invalid countdown length.");
        }
        const old = g.assignment;
        const r = draw(ids(g), g.excludes, { previous: g.previous });
        if (!r.ok) throw new AppError(400, r.reason, "Names couldn't be drawn with these settings.");
        g.assignment = r.assignment;
        g.status = "drawn";
        g.drawnAt = Date.now();
        g.revealAt = g.drawnAt + delay * 1000;
        g.questions = [];
        const changed: Id[] = [];
        for (const p of g.participants) {
          if (body.action === "redraw" && old[p.id] !== g.assignment[p.id]) changed.push(p.id);
          if (body.action === "redraw" && p.viewedResultAt && old[p.id] !== g.assignment[p.id]) p.resultChangedAt = Date.now();
        }
        return changed;
      }
      default:
        throw new AppError(400, "invalid", "Unknown action.");
    }
  });
  for (const p of newTokens) await registerParticipantToken(group.id, p);
  for (const t of removedTokens) await getRedis().del(tKey(t));
  const changedNames = result.map((id) => group.participants.find((p) => p.id === id)?.name).filter(Boolean) as string[];
  return { view: toAdminView(group), changedNames };
}

export async function deleteGroup(token: string, session: string | null | undefined): Promise<void> {
  const ref = await requireAdmin(token, session);
  const g = await loadGroup(ref.groupId);
  await getRedis().del(gKey(g.id), tKey(g.adminToken), tKey(g.inviteCode), ...g.participants.map((p) => tKey(p.token)));
}

// ---------- joining via the group link ----------

export interface JoinView {
  group: { name: string; occasion: Occasion; date: string | null; budget: number | null; message: string; organizerName: string; status: Group["status"] };
  people: { id: Id; name: string; claimed: boolean }[];
  canSelfAdd: boolean;
}

export async function getJoin(code: string): Promise<JoinView> {
  const ref = await resolveToken(code, "invite");
  const g = await loadGroup(ref.groupId);
  return {
    group: { name: g.name, occasion: g.occasion, date: g.date, budget: g.budget, message: g.message, organizerName: g.organizerName, status: g.status },
    people: g.participants.map((p) => ({ id: p.id, name: p.name, claimed: p.claimed })),
    canSelfAdd: g.status === "open" && g.participants.length < MAX_PARTICIPANTS,
  };
}

/** Claim an existing name, or add yourself (only before the draw). Returns the personal token. */
export async function join(code: string, body: { participantId?: unknown; name?: unknown }): Promise<{ token: string }> {
  const ref = await resolveToken(code, "invite");
  let added: Participant | null = null;
  const { result } = await mutate(ref.groupId, (g) => {
    if (body.participantId !== undefined) {
      const p = findParticipant(g, body.participantId);
      if (p.claimed) {
        throw new AppError(409, "already_claimed", `${p.name} has already joined. If that's you, ask the organizer for your personal link.`);
      }
      p.claimed = true;
      p.joinedAt = Date.now();
      return p.token;
    }
    if (g.status !== "open") throw new AppError(400, "closed", "Names have already been drawn. Ask the organizer to add you.");
    const name = cleanName(body.name);
    assertUniqueName(g, name);
    if (g.participants.length >= MAX_PARTICIPANTS) throw new AppError(400, "too_many", `A group can have at most ${MAX_PARTICIPANTS} people.`);
    const p = newParticipant(name, false, true);
    g.participants.push(p);
    g.excludes[p.id] = [];
    added = p;
    return p.token;
  });
  if (added) await registerParticipantToken(ref.groupId, added);
  return { token: result };
}

// ---------- participant ----------

export interface MeView {
  group: { name: string; occasion: Occasion; date: string | null; budget: number | null; message: string; organizerName: string; status: Group["status"]; inviteCode: string };
  me: { id: Id; name: string; isOrganizer: boolean; wishlist: WishItem[]; resultChanged: boolean };
  reveal: { revealAt: number | null; now: number; revealed: boolean; watching: number; total: number };
  receiver: { name: string; wishlist: WishItem[] } | null;
  myQuestions: { id: string; text: string; answer: string | null; askedAt: number }[];
  questionsForMe: { id: string; text: string; answer: string | null; askedAt: number }[];
  adminToken?: string;
}

function toMeView(g: Group, p: Participant): MeView {
  const now = Date.now();
  const revealed = g.status === "drawn" && g.revealAt !== null && now >= g.revealAt;
  const receiverId = revealed ? g.assignment[p.id] : undefined;
  const receiver = receiverId ? g.participants.find((x) => x.id === receiverId) : undefined;
  return {
    group: { name: g.name, occasion: g.occasion, date: g.date, budget: g.budget, message: g.message, organizerName: g.organizerName, status: g.status, inviteCode: g.inviteCode },
    me: { id: p.id, name: p.name, isOrganizer: p.isOrganizer, wishlist: p.wishlist, resultChanged: p.resultChangedAt !== null },
    reveal: {
      revealAt: g.status === "drawn" ? g.revealAt : null,
      now,
      revealed,
      watching: g.participants.filter((x) => x.lastSeenAt !== null && now - x.lastSeenAt < WATCHING_WINDOW_MS).length,
      total: g.participants.length,
    },
    receiver: receiver ? { name: receiver.name, wishlist: receiver.wishlist } : null,
    myQuestions: receiver
      ? g.questions.filter((q) => q.giverId === p.id && q.receiverId === receiver.id).map(({ id, text, answer, askedAt }) => ({ id, text, answer, askedAt }))
      : [],
    // The asker's identity is never included.
    questionsForMe: revealed
      ? g.questions.filter((q) => q.receiverId === p.id).map(({ id, text, answer, askedAt }) => ({ id, text, answer, askedAt }))
      : [],
    ...(p.isOrganizer ? { adminToken: g.adminToken } : {}),
  };
}

export async function getMe(token: string): Promise<MeView> {
  const ref = await resolveToken(token, "participant");
  const { group, result } = await mutate(ref.groupId, (g) => {
    const p = findParticipant(g, ref.participantId);
    const now = Date.now();
    p.lastSeenAt = now;
    if (!p.claimed) {
      p.claimed = true;
      p.joinedAt = now;
    }
    if (g.status === "drawn" && g.revealAt !== null && now >= g.revealAt && !p.viewedResultAt) p.viewedResultAt = now;
    return p.id;
  });
  return toMeView(group, group.participants.find((p) => p.id === result)!);
}

export type MeAction =
  | { action: "setWishlist"; items: unknown }
  | { action: "ask"; text: unknown }
  | { action: "answer"; questionId: unknown; answer: unknown }
  | { action: "ackChange" };

export async function meAction(token: string, body: MeAction): Promise<MeView> {
  const ref = await resolveToken(token, "participant");
  if (!body || typeof body !== "object") throw new AppError(400, "invalid", "Invalid request.");
  const { group } = await mutate(ref.groupId, (g) => {
    const p = findParticipant(g, ref.participantId);
    const now = Date.now();
    const revealed = g.status === "drawn" && g.revealAt !== null && now >= g.revealAt;
    switch (body.action) {
      case "setWishlist": {
        if (!Array.isArray(body.items)) throw new AppError(400, "invalid_wishlist", "Invalid wish list.");
        const items = body.items
          .map((it: unknown) => {
            const o = (it ?? {}) as Record<string, unknown>;
            return { text: cleanText(o.text, LIMITS.wishText, "wish"), url: cleanUrl(o.url), id: typeof o.id === "string" && o.id.length <= 20 ? o.id : newToken(6) };
          })
          .filter((it) => it.text !== "");
        if (items.length > LIMITS.wishItems) throw new AppError(400, "invalid_wishlist", `A wish list can have at most ${LIMITS.wishItems} items.`);
        p.wishlist = items;
        return;
      }
      case "ask": {
        if (!revealed) throw new AppError(400, "not_drawn", "You can ask questions once names have been drawn.");
        const text = cleanText(body.text, LIMITS.question, "question", true);
        if (g.questions.filter((q) => q.giverId === p.id).length >= 50) throw new AppError(400, "too_many_questions", "You've asked a lot of questions already.");
        g.questions.push({ id: newToken(6), giverId: p.id, receiverId: g.assignment[p.id], text, answer: null, askedAt: now, answeredAt: null });
        return;
      }
      case "answer": {
        const q = g.questions.find((x) => x.id === body.questionId && x.receiverId === p.id);
        if (!q) throw new AppError(404, "no_question", "That question no longer exists.");
        q.answer = cleanText(body.answer, LIMITS.answer, "answer", true);
        q.answeredAt = now;
        return;
      }
      case "ackChange": {
        p.resultChangedAt = null;
        return;
      }
      default:
        throw new AppError(400, "invalid", "Unknown action.");
    }
  });
  return toMeView(group, group.participants.find((p) => p.id === ref.participantId)!);
}

// ---------- test helpers ----------

/** Only for tests: read the raw group, including the hidden pairs. */
export async function __rawGroupForTests(adminToken: string): Promise<Group> {
  const ref = await resolveToken(adminToken, "admin");
  return loadGroup(ref.groupId);
}

export { todayISO };
