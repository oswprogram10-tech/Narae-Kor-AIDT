import { beforeAll, describe, expect, it } from "vitest";
import { getReadAloudPassage, validateAttempt, type ReadAloudAttemptInput } from "@/core/readaloud";

type Lib = typeof import("@/lib/readaloud");
type Db = Awaited<ReturnType<typeof import("@/lib/db").getDb>>;
type Schema = typeof import("@/lib/db").schema;

describe("낭독 호스트(저장·동의·현황)", () => {
  let lib: Lib;
  let db: Db;
  let schema: Schema;
  let eq: typeof import("drizzle-orm").eq;
  let teacherId: number;
  let otherTeacherId: number;
  let classId: number;
  let otherClassId: number;
  let assignmentId: number;
  let closedId: number;
  const stu: Record<string, number> = {};
  const P1 = "ra-34-postbox";
  const P2 = "ra-34-bee";
  const other = getReadAloudPassage("ra-56-water")!;

  /** 검사를 통과하는 결과 만들기 */
  function attempt(mode: "machine" | "self", over: Partial<ReadAloudAttemptInput> & Record<string, unknown> = {}): ReadAloudAttemptInput {
    const p = getReadAloudPassage(over.passageId ?? P1)!;
    const flagged = (over.flagged as number | undefined) ?? 4;
    const cleared = mode === "self" ? 0 : ((over.cleared as number | undefined) ?? 1);
    const secs = (over.readSeconds as number | undefined) ?? 30;
    const correct = p.eojeolCount - flagged;
    const raw: Record<string, unknown> = {
      passageId: p.id, mode, readSeconds: secs, total: p.eojeolCount, read: p.eojeolCount, correct, flagged, cleared, inserted: mode === "self" ? 0 : 1,
      wcpm: (correct * 60) / secs, wcpmAfter: ((correct + cleared) * 60) / secs,
      ...(mode === "machine" ? { engine: "browser", modelId: "narae-asr-lite", dtype: "q8", device: "wasm", rtf: 0.3 } : {}),
      ...over,
    };
    const v = validateAttempt(raw);
    if (!v.ok) throw new Error(v.error);
    return v.value;
  }

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    delete process.env.DATABASE_URL;
    const dbMod = await import("@/lib/db");
    schema = dbMod.schema;
    db = await dbMod.getDb();
    eq = (await import("drizzle-orm")).eq;
    lib = await import("@/lib/readaloud");
    const [t] = await db.insert(schema.teachers).values({ email: "t@example.test", displayName: "교사", passwordHash: "x" }).returning();
    const [t2] = await db.insert(schema.teachers).values({ email: "t2@example.test", displayName: "교사2", passwordHash: "x" }).returning();
    teacherId = t.id;
    otherTeacherId = t2.id;
    const [c] = await db.insert(schema.classes).values({ teacherId, name: "3-1", grade: 3, joinCode: "READA1" }).returning();
    const [c2] = await db.insert(schema.classes).values({ teacherId: t2.id, name: "3-2", grade: 3, joinCode: "READA2" }).returning();
    classId = c.id;
    otherClassId = c2.id;
    for (const [name, number] of [["agree", 1], ["nope", 2], ["third", 3]] as const) {
      const [s] = await db.insert(schema.students).values({ classId, number, nickname: name, pinHash: "x" }).returning();
      stu[name] = s.id;
    }
    const [o] = await db.insert(schema.students).values({ classId: otherClassId, number: 1, nickname: "outsider", pinHash: "x" }).returning();
    stu.outsider = o.id;
    const base = { classId, activityId: null, genreId: "", organizer: [], rubric: [], coachEnabled: false, kind: "read-aloud" as const, standardCodes: ["4국02-01"], prompt: "낭독" };
    const [a] = await db.insert(schema.assignments).values({ ...base, title: "낭독", settings: { readAloud: { passageIds: [P1, P2], asrTier: "auto" } } }).returning();
    const [b] = await db.insert(schema.assignments).values({ ...base, title: "닫힘", isOpen: false, settings: { readAloud: { passageIds: [P1], asrTier: "auto" } } }).returning();
    assignmentId = a.id;
    closedId = b.id;
  });

  it("켤 때 확인 체크가 없으면 거절하고, 켜면 시각이 남는다", async () => {
    const no = await lib.setClassReadAloud(teacherId, classId, true, false);
    expect(no).toMatchObject({ ok: false, status: 400 });
    let [k] = await db.select().from(schema.classes).where(eq(schema.classes.id, classId));
    expect(k.readAloudEnabledAt).toBeNull();
    expect((await lib.setClassReadAloud(otherTeacherId, classId, true, true)).ok).toBe(false); // 다른 교사
    expect((await lib.setClassReadAloud(teacherId, classId, true, true)).ok).toBe(true);
    [k] = await db.select().from(schema.classes).where(eq(schema.classes.id, classId));
    expect(k.readAloudEnabledAt).toBeInstanceOf(Date);
    const first = k.readAloudEnabledAt!.getTime();
    await lib.setClassReadAloud(teacherId, classId, true, true);
    [k] = await db.select().from(schema.classes).where(eq(schema.classes.id, classId));
    expect(k.readAloudEnabledAt!.getTime()).toBe(first); // 다시 켜도 처음 켠 시각 유지
    expect((await lib.setClassReadAloud(teacherId, classId, false, false)).ok).toBe(true);
    [k] = await db.select().from(schema.classes).where(eq(schema.classes.id, classId));
    expect(k.readAloudEnabledAt).toBeNull();
  });

  it("꺼진 학급에서는 동의한 학생도 machine 저장을 거절하고 self 는 허용한다", async () => {
    expect((await lib.setStudentConsent(teacherId, classId, stu.agree, true)).ok).toBe(true);
    const off = await lib.saveAttempt(stu.agree, classId, assignmentId, attempt("machine"));
    expect(off).toMatchObject({ ok: false, status: 403 });
    const selfOk = await lib.saveAttempt(stu.agree, classId, assignmentId, attempt("self", { passageId: P2 }));
    expect(selfOk).toMatchObject({ ok: true, attemptNo: 1 });
  });

  it("학급을 켜면 동의한 학생만 machine 을 저장하고, 동의 없는 학생은 self 만 저장한다", async () => {
    await lib.setClassReadAloud(teacherId, classId, true, true);
    expect(await lib.saveAttempt(stu.nope, classId, assignmentId, attempt("machine"))).toMatchObject({ ok: false, status: 403 });
    expect(await lib.saveAttempt(stu.nope, classId, assignmentId, attempt("self", { flagged: 6 }))).toMatchObject({ ok: true, attemptNo: 1 });
    expect(await lib.saveAttempt(stu.agree, classId, assignmentId, attempt("machine"))).toMatchObject({ ok: true, attemptNo: 1 });
    // 동의 해제하면 다시 거절
    await lib.setStudentConsent(teacherId, classId, stu.agree, false);
    expect(await lib.saveAttempt(stu.agree, classId, assignmentId, attempt("machine"))).toMatchObject({ ok: false, status: 403 });
    await lib.setStudentConsent(teacherId, classId, stu.agree, true);
  });

  it("교사만 자기 학급 학생의 동의를 바꾸고, 일괄 켜기·끄기가 된다", async () => {
    expect(await lib.setStudentConsent(otherTeacherId, classId, stu.third, true)).toMatchObject({ ok: false });
    expect(await lib.setStudentConsent(teacherId, classId, stu.outsider, true)).toMatchObject({ ok: false }); // 다른 학급 학생
    await lib.setAllConsent(teacherId, classId, true);
    let rows = await db.select().from(schema.students).where(eq(schema.students.classId, classId));
    expect(rows.every((s) => s.readAloudConsent)).toBe(true);
    const [out] = await db.select().from(schema.students).where(eq(schema.students.id, stu.outsider));
    expect(out.readAloudConsent).toBe(false);
    await lib.setAllConsent(teacherId, classId, false);
    rows = await db.select().from(schema.students).where(eq(schema.students.classId, classId));
    expect(rows.some((s) => s.readAloudConsent)).toBe(false);
    await lib.setStudentConsent(teacherId, classId, stu.agree, true);
  });

  it("다른 학급 학생·과제 밖의 글·닫힌 과제·다른 종류 과제는 거절한다", async () => {
    expect(await lib.saveAttempt(stu.outsider, classId, assignmentId, attempt("self"))).toMatchObject({ ok: false, status: 404 });
    expect(await lib.saveAttempt(stu.outsider, otherClassId, assignmentId, attempt("self"))).toMatchObject({ ok: false, status: 404 });
    expect(await lib.saveAttempt(stu.agree, classId, assignmentId, attempt("self", { passageId: other.id }))).toMatchObject({ ok: false, status: 400 });
    expect(await lib.saveAttempt(stu.agree, classId, closedId, attempt("self"))).toMatchObject({ ok: false, status: 403 });
    const [w] = await db.insert(schema.assignments).values({ classId, title: "글쓰기", genreId: "x", standardCodes: [], prompt: "", organizer: [], rubric: [] }).returning();
    expect(await lib.saveAttempt(stu.agree, classId, w.id, attempt("self"))).toMatchObject({ ok: false, status: 404 });
  });

  it("글당 다섯 번까지만 저장하고 여섯 번째는 거절한다(번호는 1부터 차례로)", async () => {
    const nos: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await lib.saveAttempt(stu.third, classId, assignmentId, attempt("self", { flagged: 8 - i }));
      expect(r.ok).toBe(true);
      if (r.ok) nos.push(r.attemptNo);
    }
    expect(nos).toEqual([1, 2, 3, 4, 5]);
    const sixth = await lib.saveAttempt(stu.third, classId, assignmentId, attempt("self"));
    expect(sixth).toMatchObject({ ok: false, status: 409 });
    if (!sixth.ok) expect(sixth.error).toContain("5번");
    // 다른 글은 따로 센다
    expect(await lib.saveAttempt(stu.third, classId, assignmentId, attempt("self", { passageId: P2 }))).toMatchObject({ ok: true, attemptNo: 1 });
  });

  it("동시에 저장해도 번호가 겹치지 않는다", async () => {
    const [s] = await db.insert(schema.students).values({ classId, number: 4, nickname: "racer", pinHash: "x" }).returning();
    const results = await Promise.all([1, 2, 3].map(() => lib.saveAttempt(s.id, classId, assignmentId, attempt("self"))));
    const nos = results.filter((r) => r.ok).map((r) => (r.ok ? r.attemptNo : 0)).sort();
    expect(new Set(nos).size).toBe(nos.length);
    expect(nos.length).toBeGreaterThan(0);
  });

  it("학생 상태 조회: 켜짐·동의·글 목록·남은 횟수", async () => {
    const v = await lib.studentReadAloudView(stu.third, classId, assignmentId);
    expect(v).toMatchObject({ classEnabled: true, consent: false, canRecord: false, asrTier: "auto" });
    expect(v!.passages.map((p) => [p.id, p.attempts, p.attemptsLeft])).toEqual([[P1, 5, 0], [P2, 1, 4]]);
    const a = await lib.studentReadAloudView(stu.agree, classId, assignmentId);
    expect(a).toMatchObject({ consent: true, canRecord: true });
    expect(await lib.studentReadAloudView(stu.outsider, classId, assignmentId)).toBeNull();
  });

  it("교사 현황: 학생별·글별 집계(가장 좋은 값·변화·표시 비율·지운 비율·대체 활동 분리)", async () => {
    // agree: machine 두 번(글1) 추가 저장
    await lib.saveAttempt(stu.agree, classId, assignmentId, attempt("machine", { flagged: 2, cleared: 2, readSeconds: 20 }));
    const st = await lib.readAloudStatus(assignmentId, classId);
    expect(st).not.toBeNull();
    expect(st!.passageIds).toEqual([P1, P2]);
    expect(st!.classEnabled).toBe(true);
    const agree = st!.rows.find((r) => r.studentId === stu.agree)!;
    const p1 = agree.passages[0];
    expect(p1.machine!.attempts).toBe(2);
    expect(p1.self).toBeNull();
    expect(p1.machine!.firstWcpm).toBeLessThan(p1.machine!.bestWcpm + 1e-9);
    expect(p1.machine!.lastWcpm).toBeGreaterThan(p1.machine!.firstWcpm); // 20초에 62어절이 30초 58어절보다 빠름
    expect(p1.machine!.bestWcpmAfter).toBeGreaterThanOrEqual(p1.machine!.bestWcpm);
    const total = getReadAloudPassage(P1)!.eojeolCount;
    expect(p1.machine!.flaggedRatio).toBeCloseTo((4 + 2) / (total * 2), 5);
    expect(p1.machine!.clearedRatio).toBeCloseTo((1 + 2) / 6, 5);
    const nope = st!.rows.find((r) => r.studentId === stu.nope)!;
    expect(nope.consent).toBe(false);
    expect(nope.passages[0].machine).toBeNull();
    expect(nope.passages[0].self!.attempts).toBe(1);
    expect(nope.passages[0].self!.flaggedRatio).toBeCloseTo(6 / total, 5);
    expect(await lib.readAloudStatus(closedId + 100, classId)).toBeNull();
  });

  it("CSV 는 숫자만 있고 별명·글 내용이 없다", async () => {
    const csv = await lib.readAloudCsv(assignmentId, classId);
    const [head, ...lines] = csv.trim().split("\n");
    expect(head).toBe(
      "student_number,passage_id,attempt_no,mode,read_seconds,total,read,correct,flagged,cleared,inserted,wcpm,wcpm_after,engine,model_id,dtype,device,rtf",
    );
    expect(lines.length).toBeGreaterThan(5);
    expect(csv).not.toContain("agree");
    expect(csv).not.toContain("산골");
    for (const l of lines) expect(l.split(",")).toHaveLength(head.split(",").length);
  });

  it("시도 지우기: 담임만, 그 학생·글만 지워지고 다시 저장할 수 있다", async () => {
    expect(await lib.deleteAttempts(otherTeacherId, assignmentId, stu.third, P1)).toMatchObject({ ok: false });
    expect((await lib.deleteAttempts(teacherId, assignmentId, stu.third, P1)).ok).toBe(true);
    const v = await lib.studentReadAloudView(stu.third, classId, assignmentId);
    expect(v!.passages.map((p) => p.attempts)).toEqual([0, 1]);
    expect(await lib.saveAttempt(stu.third, classId, assignmentId, attempt("self"))).toMatchObject({ ok: true, attemptNo: 1 });
    const st = await lib.readAloudStatus(assignmentId, classId);
    expect(st!.rows.find((r) => r.studentId === stu.agree)!.attempts).toBeGreaterThan(0); // 다른 학생 기록은 그대로
  });

  it("전사·소리를 담는 칸이 표에 없다", () => {
    const cols = Object.keys(schema.readAloudAttempts);
    for (const bad of ["transcript", "text", "audio", "hypothesis"]) expect(cols).not.toContain(bad);
  });
});
