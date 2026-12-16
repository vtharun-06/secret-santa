import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";

process.env.REDIS_URL ??= "redis://localhost:6379";
process.env.REDIS_PREFIX = `test-${randomBytes(4).toString("hex")}:`;

import {
  AppError,
  adminAction,
  createGroup,
  deleteGroup,
  getAdmin,
  getJoin,
  getMe,
  join,
  meAction,
  __rawGroupForTests as raw,
} from "@/lib/groups";
import { isValidAssignment } from "@/lib/draw";
import { getRedis } from "@/lib/redis";

afterAll(async () => {
  const r = getRedis();
  const keys = await r.keys(`${process.env.REDIS_PREFIX}*`);
  if (keys.length) await r.del(...keys);
  r.disconnect();
});

const future = new Date(Date.now() + 10 * 86400e3).toISOString().slice(0, 10);

async function expectError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

async function makeGroup(names = ["Bo", "Cara", "Dev"], extra: Record<string, unknown> = {}) {
  const { adminToken } = await createGroup({ organizerName: "Alex", includeOrganizer: true, names, budget: 500, date: future, ...extra });
  return adminToken;
}

async function assertValid(adminToken: string) {
  const g = await raw(adminToken);
  expect(isValidAssignment(g.participants.map((p) => p.id), g.excludes, g.assignment)).toBe(true);
  return g;
}

describe("creating a group", () => {
  it("creates with organizer included and defaults", async () => {
    const t = await makeGroup();
    const v = await getAdmin(t);
    expect(v.participants.map((p) => p.name)).toEqual(["Alex", "Bo", "Cara", "Dev"]);
    expect(v.participants[0].isOrganizer).toBe(true);
    expect(v.participants[0].claimed).toBe(true);
    expect(v.group.name).toMatch(/^Secret Santa \d{4}$/);
    expect(v.group.budget).toBe(500);
    expect(v.canDraw).toBe(true);
  });

  it("organizer can stay out of the draw", async () => {
    const { adminToken } = await createGroup({ organizerName: "Alex", includeOrganizer: false, names: ["Bo", "Cara", "Dev"] });
    const v = await getAdmin(adminToken);
    expect(v.participants.map((p) => p.name)).toEqual(["Bo", "Cara", "Dev"]);
    expect(v.group.organizerName).toBe("Alex");
  });

  it("organizer left out may share a name with a participant", async () => {
    const { adminToken } = await createGroup({ organizerName: "Alex", includeOrganizer: false, names: ["Alex", "Bo", "Cara"] });
    expect((await getAdmin(adminToken)).participants.length).toBe(3);
  });

  it("rejects duplicates (case/spacing-insensitive) and bad names", async () => {
    await expectError(createGroup({ organizerName: "Alex", names: ["alex"] }), "duplicate_name");
    await expectError(createGroup({ organizerName: "Alex", names: ["Bo", " bo "] }), "duplicate_name");
    await expectError(createGroup({ organizerName: "  ", names: [] }), "invalid_name");
    await expectError(createGroup({ organizerName: "x".repeat(41), names: [] }), "invalid_name");
  });

  it("ignores blank name rows", async () => {
    const t = await makeGroup(["Bo", "", "  ", "Cara"]);
    expect((await getAdmin(t)).participants.length).toBe(3);
  });

  it("validates budget, date, occasion, message", async () => {
    await expectError(makeGroup(undefined, { budget: -5 }), "invalid_budget");
    await expectError(makeGroup(undefined, { budget: 12.5 }), "invalid_budget");
    await expectError(makeGroup(undefined, { budget: "abc" }), "invalid_budget");
    await expectError(makeGroup(undefined, { budget: 100_000_001 }), "invalid_budget");
    expect((await getAdmin(await makeGroup(undefined, { budget: "₹1,500" }))).group.budget).toBe(1500);
    expect((await getAdmin(await makeGroup(undefined, { budget: null }))).group.budget).toBe(null);
    await expectError(makeGroup(undefined, { date: "2020-01-01" }), "invalid_date");
    await expectError(makeGroup(undefined, { date: "2026-02-30" }), "invalid_date");
    await expectError(makeGroup(undefined, { date: "tomorrow" }), "invalid_date");
    await expectError(makeGroup(undefined, { occasion: "Halloween party" }), "invalid_occasion");
    await expectError(makeGroup(undefined, { message: "x".repeat(501) }), "invalid_message");
  });

  it("allows creating with fewer than 3 (names added later) but not drawing", async () => {
    const { adminToken } = await createGroup({ organizerName: "Alex", names: [] });
    const v = await getAdmin(adminToken);
    expect(v.canDraw).toBe(false);
    expect(v.cannotDrawReason).toMatch(/at least 3/);
    await expectError(adminAction(adminToken, { action: "draw" }), "too_few");
  });

  it("rejects impossible exclusions at creation", async () => {
    await expectError(makeGroup(["Bo", "Cara"], { excludesByName: { Alex: ["Bo", "Cara"] } }), "impossible");
    await expectError(makeGroup(["Bo", "Cara"], { excludesByName: { Alex: ["Zed"] } }), "invalid_exclusions");
  });
});

describe("drawing", () => {
  it("draws a valid assignment and hides it from the organizer view", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"], { excludesByName: { Bo: ["Cara"], Cara: ["Bo"] } });
    const res = await adminAction(t, { action: "draw" });
    expect(res.view.group.status).toBe("drawn");
    expect(JSON.stringify(res.view)).not.toContain("assignment");
    const g = await assertValid(t);
    const id = (n: string) => g.participants.find((p) => p.name === n)!.id;
    expect(g.assignment[id("Bo")]).not.toBe(id("Cara"));
    expect(g.assignment[id("Cara")]).not.toBe(id("Bo"));
  });

  it("can't draw twice; redraw makes a fresh valid draw", async () => {
    const t = await makeGroup();
    await adminAction(t, { action: "draw" });
    await expectError(adminAction(t, { action: "draw" }), "already_drawn");
    await adminAction(t, { action: "redraw" });
    await assertValid(t);
  });

  it("works for the smallest group (3)", async () => {
    const t = await makeGroup(["Bo", "Cara"]);
    await adminAction(t, { action: "draw" });
    await assertValid(t);
  });

  it("rejects bad countdown values", async () => {
    const t = await makeGroup();
    await expectError(adminAction(t, { action: "draw", revealInSeconds: -1 }), "invalid_delay");
    await expectError(adminAction(t, { action: "draw", revealInSeconds: 99999 }), "invalid_delay");
    await expectError(adminAction(t, { action: "draw", revealInSeconds: "abc" }), "invalid_delay");
  });

  it("live reveal: result hidden until the countdown ends", async () => {
    const t = await makeGroup();
    const g0 = await raw(t);
    const bo = g0.participants.find((p) => p.name === "Bo")!;
    await adminAction(t, { action: "draw", revealInSeconds: 2 });
    const before = await getMe(bo.token);
    expect(before.reveal.revealed).toBe(false);
    expect(before.receiver).toBeNull();
    expect(before.reveal.revealAt! - before.reveal.now).toBeGreaterThan(0);
    expect(before.reveal.watching).toBeGreaterThanOrEqual(1);
    await new Promise((r) => setTimeout(r, 2100));
    const after = await getMe(bo.token);
    expect(after.reveal.revealed).toBe(true);
    expect(after.receiver).not.toBeNull();
    expect(after.receiver!.name).not.toBe("Bo");
  });
});

describe("participants and links", () => {
  it("join page lists people; claiming locks the name", async () => {
    const t = await makeGroup();
    const code = (await getAdmin(t)).group.inviteCode;
    const j = await getJoin(code);
    expect(j.people.find((p) => p.name === "Alex")!.claimed).toBe(true);
    const bo = j.people.find((p) => p.name === "Bo")!;
    const { token } = await join(code, { participantId: bo.id });
    expect((await getMe(token)).me.name).toBe("Bo");
    await expectError(join(code, { participantId: bo.id }), "already_claimed");
  });

  it("self-add before the draw, blocked after; duplicates refused", async () => {
    const t = await makeGroup();
    const code = (await getAdmin(t)).group.inviteCode;
    await expectError(join(code, { name: "cara" }), "duplicate_name");
    const { token } = await join(code, { name: "Fay" });
    expect((await getMe(token)).me.name).toBe("Fay");
    expect((await getAdmin(t)).participants.map((p) => p.name)).toContain("Fay");
    await adminAction(t, { action: "draw" });
    await expectError(join(code, { name: "Gus" }), "closed");
  });

  it("wrong or wrong-kind tokens are 404", async () => {
    const t = await makeGroup();
    const code = (await getAdmin(t)).group.inviteCode;
    await expectError(getAdmin("nope"), "not_found");
    await expectError(getAdmin(code), "not_found"); // invite code is not an admin token
    await expectError(getMe(t), "not_found"); // admin token is not a personal token
    await expectError(getAdmin("../../etc"), "not_found");
  });

  it("each person sees only their own drawn name", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"]);
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    for (const p of g.participants) {
      const me = await getMe(p.token);
      const expected = g.participants.find((x) => x.id === g.assignment[p.id])!.name;
      expect(me.receiver!.name).toBe(expected);
      const s = JSON.stringify(me);
      // nobody else's pairing leaks into the payload
      expect(s).not.toContain("assignment");
      expect(s).not.toContain("giverId");
    }
  });

  it("only the organiser can draw: personal and invite links can't", async () => {
    const t = await makeGroup();
    const g = await raw(t);
    for (const p of g.participants) {
      await expectError(adminAction(p.token, { action: "draw" }), "not_found");
      await expectError(adminAction(p.token, { action: "redraw" }), "not_found");
    }
    await expectError(adminAction(g.inviteCode, { action: "draw" }), "not_found");
    expect((await raw(t)).status).toBe("open");
  });

  it("organizer's personal page links back to the admin page; others' don't", async () => {
    const t = await makeGroup();
    const g = await raw(t);
    expect((await getMe(g.participants[0].token)).adminToken).toBe(t);
    expect((await getMe(g.participants[1].token)).adminToken).toBeUndefined();
  });
});

describe("changes after the draw", () => {
  it("adding someone changes exactly one existing pair, flagged if they'd seen it", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"]);
    await adminAction(t, { action: "draw" });
    const before = await raw(t);
    for (const p of before.participants) await getMe(p.token); // everyone views their result
    const res = await adminAction(t, { action: "addParticipant", name: "Fay" });
    const after = await assertValid(t);
    expect(res.changedNames).toContain("Fay");
    expect(res.changedNames!.length).toBe(2);
    const changed = after.participants.filter((p) => p.resultChangedAt !== null).map((p) => p.name);
    expect(changed.length).toBe(1);
    const fay = after.participants.find((p) => p.name === "Fay")!;
    expect((await getMe(fay.token)).receiver).not.toBeNull();
  });

  it("removing someone re-fits whoever drew them; minimum 3 enforced", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev"]);
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    const dev = g.participants.find((p) => p.name === "Dev")!;
    const res = await adminAction(t, { action: "removeParticipant", participantId: dev.id });
    expect(res.changedNames!.length).toBeGreaterThanOrEqual(1);
    const g2 = await assertValid(t);
    expect(g2.participants.length).toBe(3);
    expect(Object.values(g2.assignment)).not.toContain(dev.id);
    await expectError(getMe(dev.token), "not_found"); // removed person's link stops working
    await expectError(adminAction(t, { action: "removeParticipant", participantId: g2.participants[1].id }), "too_few");
  });

  it("removing before the draw is fine below 3", async () => {
    const t = await makeGroup(["Bo"]);
    const g = await raw(t);
    await adminAction(t, { action: "removeParticipant", participantId: g.participants[1].id });
    expect((await getAdmin(t)).participants.length).toBe(1);
  });

  it("editing exclusions after the draw keeps it valid with few changes; impossible ones rejected", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"]);
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    const alex = g.participants[0];
    const excludes = { ...g.excludes, [alex.id]: [g.assignment[alex.id]] };
    const res = await adminAction(t, { action: "setExclusions", excludes });
    expect(res.changedNames).toContain("Alex");
    expect(res.changedNames!.length).toBeLessThanOrEqual(3);
    await assertValid(t);
    const others = g.participants.filter((p) => p.id !== alex.id).map((p) => p.id);
    await expectError(adminAction(t, { action: "setExclusions", excludes: { ...g.excludes, [alex.id]: others } }), "impossible");
    await assertValid(t); // unchanged after the rejected edit
  });

  it("exclusion lists are sanitised", async () => {
    const t = await makeGroup();
    const g = await raw(t);
    const [a, b] = g.participants;
    const res = await adminAction(t, { action: "setExclusions", excludes: { [a.id]: [a.id, b.id, b.id] } });
    expect(res.view.excludes[a.id]).toEqual([b.id]);
    await expectError(adminAction(t, { action: "setExclusions", excludes: { nobody: [] } }), "invalid_exclusions");
    await expectError(adminAction(t, { action: "setExclusions", excludes: { [a.id]: ["nobody"] } }), "invalid_exclusions");
  });

  it("renaming keeps pairs and refuses duplicates", async () => {
    const t = await makeGroup();
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    await adminAction(t, { action: "renameParticipant", participantId: g.participants[1].id, name: "Bobby" });
    const g2 = await raw(t);
    expect(g2.assignment).toEqual(g.assignment);
    await expectError(adminAction(t, { action: "renameParticipant", participantId: g.participants[1].id, name: "cara" }), "duplicate_name");
    // renaming to the same name with different case is fine
    await adminAction(t, { action: "renameParticipant", participantId: g.participants[1].id, name: "BOBBY" });
  });

  it("updating details validates input", async () => {
    const t = await makeGroup();
    const res = await adminAction(t, { action: "updateDetails", name: "Office party", budget: 1000, message: "Hi!" });
    expect(res.view.group).toMatchObject({ name: "Office party", budget: 1000, message: "Hi!" });
    await expectError(adminAction(t, { action: "updateDetails", name: "" }), "invalid_group name");
    await expectError(adminAction(t, { action: "updateDetails", budget: 0 }), "invalid_budget");
  });
});

describe("wish lists and anonymous questions", () => {
  it("wish list is saved, validated and shown to the giver", async () => {
    const t = await makeGroup();
    const g = await raw(t);
    const bo = g.participants[1];
    await meAction(bo.token, { action: "setWishlist", items: [{ text: "Book" }, { text: "Mug", url: "example.com/mug" }, { text: "  " }] });
    const me = await getMe(bo.token);
    expect(me.me.wishlist.map((w) => w.text)).toEqual(["Book", "Mug"]);
    expect(me.me.wishlist[1].url).toBe("https://example.com/mug");
    await expectError(meAction(bo.token, { action: "setWishlist", items: [{ text: "x", url: "javascript:alert(1)" }] }), "invalid_url");
    await expectError(meAction(bo.token, { action: "setWishlist", items: Array.from({ length: 31 }, () => ({ text: "x" })) }), "invalid_wishlist");
    await adminAction(t, { action: "draw" });
    const g2 = await raw(t);
    const giver = g2.participants.find((p) => g2.assignment[p.id] === bo.id)!;
    expect((await getMe(giver.token)).receiver!.wishlist.map((w) => w.text)).toEqual(["Book", "Mug"]);
  });

  it("questions are anonymous, answerable, and only between giver and receiver", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev"]);
    const g0 = await raw(t);
    await expectError(meAction(g0.participants[0].token, { action: "ask", text: "hi" }), "not_drawn");
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    const giver = g.participants[0];
    const receiver = g.participants.find((p) => p.id === g.assignment[giver.id])!;
    await meAction(giver.token, { action: "ask", text: "What size?" });
    const rv = await getMe(receiver.token);
    expect(rv.questionsForMe.map((q) => q.text)).toEqual(["What size?"]);
    expect(JSON.stringify(rv.questionsForMe)).not.toContain(giver.id);
    expect(JSON.stringify(rv.questionsForMe)).not.toContain(giver.name);
    await meAction(receiver.token, { action: "answer", questionId: rv.questionsForMe[0].id, answer: "Medium" });
    expect((await getMe(giver.token)).myQuestions[0].answer).toBe("Medium");
    const third = g.participants.find((p) => p.id !== giver.id && p.id !== receiver.id)!;
    await expectError(meAction(third.token, { action: "answer", questionId: rv.questionsForMe[0].id, answer: "x" }), "no_question");
    await expectError(meAction(giver.token, { action: "ask", text: "   " }), "invalid_question");
  });

  it("questions are dropped when the pair changes", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"]);
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    const giver = g.participants[0];
    await meAction(giver.token, { action: "ask", text: "Q?" });
    await adminAction(t, { action: "setExclusions", excludes: { ...g.excludes, [giver.id]: [g.assignment[giver.id]] } });
    expect((await getMe(giver.token)).myQuestions).toEqual([]);
  });

  it("acknowledging a changed result clears the notice", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"]);
    await adminAction(t, { action: "draw" });
    const g = await raw(t);
    const p = g.participants[0];
    await getMe(p.token);
    await adminAction(t, { action: "setExclusions", excludes: { ...g.excludes, [p.id]: [g.assignment[p.id]] } });
    expect((await getMe(p.token)).me.resultChanged).toBe(true);
    expect((await meAction(p.token, { action: "ackChange" })).me.resultChanged).toBe(false);
  });
});

describe("next year and deletion", () => {
  it("copy for next time keeps people + exclusions and avoids last year's pairs", async () => {
    const t = await makeGroup(["Bo", "Cara", "Dev", "Eve"], { excludesByName: { Bo: ["Cara"] }, name: "Santa 2026" });
    await adminAction(t, { action: "draw" });
    const old = await raw(t);
    const { newAdminToken } = await adminAction(t, { action: "copyForNextTime" });
    const v = await getAdmin(newAdminToken!);
    expect(v.group.name).toBe("Santa 2027");
    expect(v.group.reusesPreviousPairs).toBe(true);
    expect(v.participants.map((p) => p.name)).toEqual(old.participants.map((p) => p.name));
    await adminAction(newAdminToken!, { action: "draw" });
    const fresh = await raw(newAdminToken!);
    const name = (gr: typeof old, id: string) => gr.participants.find((p) => p.id === id)!.name;
    for (const p of fresh.participants) {
      const oldP = old.participants.find((x) => x.name === p.name)!;
      expect(name(fresh, fresh.assignment[p.id])).not.toBe(name(old, old.assignment[oldP.id]));
    }
    const bo = fresh.participants.find((p) => p.name === "Bo")!;
    expect(name(fresh, fresh.assignment[bo.id])).not.toBe("Cara");
  });

  it("delete removes the group and every link", async () => {
    const t = await makeGroup();
    const g = await raw(t);
    await deleteGroup(t);
    await expectError(getAdmin(t), "not_found");
    await expectError(getJoin(g.inviteCode), "not_found");
    await expectError(getMe(g.participants[1].token), "not_found");
  });
});

describe("concurrency", () => {
  it("20 people joining at once all get in, no lost updates", async () => {
    const { adminToken } = await createGroup({ organizerName: "Alex", names: [] });
    const code = (await getAdmin(adminToken)).group.inviteCode;
    await Promise.all(Array.from({ length: 20 }, (_, i) => join(code, { name: `Person ${i}` })));
    expect((await getAdmin(adminToken)).participants.length).toBe(21);
  });

  it("two people racing for the same name: exactly one wins", async () => {
    const t = await makeGroup();
    const code = (await getAdmin(t)).group.inviteCode;
    const bo = (await getJoin(code)).people.find((p) => p.name === "Bo")!;
    const results = await Promise.allSettled([join(code, { participantId: bo.id }), join(code, { participantId: bo.id })]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
  });

  it("double-clicking Draw draws once", async () => {
    const t = await makeGroup();
    const results = await Promise.allSettled([adminAction(t, { action: "draw" }), adminAction(t, { action: "draw" })]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    await assertValid(t);
  });
});
