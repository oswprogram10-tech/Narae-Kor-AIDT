import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { READ_ALOUD_MAX_ATTEMPTS, getReadAloudPassage, type ReadAloudAttemptInput } from "@/core/readaloud";
import { readAloudSettingsOf, type ReadAloudAsrTier } from "@/lib/assignment-settings";
import { READ_ALOUD_CSV_HEADER, summarizePassages, type AttemptView, type PassageSummary } from "@/lib/readaloud-rules";

// 낭독 유창성 과제의 서버 쪽: 학급 켜기·끄기, 학생 녹음 동의, 시도 저장(숫자만), 교사 현황.
// 소리와 인식한 글(전사)은 서버로 오지 않고 저장하지 않는다.

export type Result<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };

async function ownedClassRow(teacherId: number, classId: number) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.classes)
    .where(and(eq(schema.classes.id, classId), eq(schema.classes.teacherId, teacherId)));
  return row ?? null;
}

/** 학급 낭독 기능 켜기·끄기. 켤 때는 학교장 승인·보호자 동의 확인(confirmed)이 꼭 필요하다. */
export async function setClassReadAloud(teacherId: number, classId: number, enable: boolean, confirmed: boolean): Promise<Result> {
  const klass = await ownedClassRow(teacherId, classId);
  if (!klass) return { ok: false, status: 404, error: "학급을 찾을 수 없어요." };
  const db = await getDb();
  if (enable) {
    if (!confirmed) return { ok: false, status: 400, error: "학교장 승인과 보호자 동의를 받았는지 확인해 주세요." };
    // 이미 켜져 있으면 처음 켠 시각을 그대로 둔다.
    if (!klass.readAloudEnabledAt) await db.update(schema.classes).set({ readAloudEnabledAt: new Date() }).where(eq(schema.classes.id, classId));
  } else {
    await db.update(schema.classes).set({ readAloudEnabledAt: null }).where(eq(schema.classes.id, classId));
  }
  return { ok: true };
}

/** 학생 한 명의 녹음 동의 표시(교사 학급의 학생만) */
export async function setStudentConsent(teacherId: number, classId: number, studentId: number, consent: boolean): Promise<Result> {
  if (!(await ownedClassRow(teacherId, classId))) return { ok: false, status: 404, error: "학급을 찾을 수 없어요." };
  const db = await getDb();
  const rows = await db
    .update(schema.students)
    .set({ readAloudConsent: consent })
    .where(and(eq(schema.students.id, studentId), eq(schema.students.classId, classId)))
    .returning({ id: schema.students.id });
  return rows.length ? { ok: true } : { ok: false, status: 404, error: "학생을 찾을 수 없어요." };
}

/** 학급 전체 학생의 녹음 동의를 한꺼번에 켜거나 끈다. */
export async function setAllConsent(teacherId: number, classId: number, consent: boolean): Promise<Result> {
  if (!(await ownedClassRow(teacherId, classId))) return { ok: false, status: 404, error: "학급을 찾을 수 없어요." };
  const db = await getDb();
  await db.update(schema.students).set({ readAloudConsent: consent }).where(eq(schema.students.classId, classId));
  return { ok: true };
}

export interface StudentReadAloudView {
  assignmentId: number;
  title: string;
  isOpen: boolean;
  /** 학급 기능이 켜져 있는지 */
  classEnabled: boolean;
  /** 내 녹음 동의 */
  consent: boolean;
  /** 녹음해서 읽을 수 있는지(학급 켜짐 + 내 동의). 아니면 대체 활동 */
  canRecord: boolean;
  asrTier: ReadAloudAsrTier;
  passages: { id: string; title: string; text: string; eojeolCount: number; attempts: number; attemptsLeft: number }[];
}

/** 학생 낭독 화면에 필요한 상태(서버 컴포넌트에서 부른다). 과제가 내 학급의 낭독 과제가 아니면 null. */
export async function studentReadAloudView(studentId: number, classId: number, assignmentId: number): Promise<StudentReadAloudView | null> {
  const db = await getDb();
  const [row] = await db
    .select({ a: schema.assignments, k: schema.classes, s: schema.students })
    .from(schema.assignments)
    .innerJoin(schema.classes, eq(schema.assignments.classId, schema.classes.id))
    .innerJoin(schema.students, and(eq(schema.students.classId, schema.classes.id), eq(schema.students.id, studentId)))
    .where(and(eq(schema.assignments.id, assignmentId), eq(schema.assignments.classId, classId)));
  if (!row || row.a.kind !== "read-aloud") return null;
  const settings = readAloudSettingsOf(row.a.settings);
  if (!settings) return null;
  const mine = await db
    .select({ passageId: schema.readAloudAttempts.passageId })
    .from(schema.readAloudAttempts)
    .where(and(eq(schema.readAloudAttempts.assignmentId, assignmentId), eq(schema.readAloudAttempts.studentId, studentId)));
  const classEnabled = row.k.readAloudEnabledAt !== null;
  const consent = row.s.readAloudConsent;
  return {
    assignmentId,
    title: row.a.title,
    isOpen: row.a.isOpen,
    classEnabled,
    consent,
    canRecord: classEnabled && consent,
    asrTier: settings.asrTier,
    passages: settings.passageIds.flatMap((id) => {
      const p = getReadAloudPassage(id);
      if (!p) return [];
      const attempts = mine.filter((m) => m.passageId === id).length;
      return [{ id, title: p.title, text: p.text, eojeolCount: p.eojeolCount, attempts, attemptsLeft: Math.max(0, READ_ALOUD_MAX_ATTEMPTS - attempts) }];
    }),
  };
}

/**
 * 시도 하나를 저장한다(입력은 validateAttempt 를 통과한 값). 확인: 학생이 그 학급 소속, 과제가 그 학급의 열린 낭독 과제, 글이 과제의 글,
 * machine 이면 학급 켜짐 + 학생 동의, 글당 최대 5번. 번호는 유일 인덱스로 겹치지 않게 매긴다.
 */
export async function saveAttempt(studentId: number, classId: number, assignmentId: number, input: ReadAloudAttemptInput): Promise<Result<{ attemptNo: number }>> {
  const view = await studentReadAloudView(studentId, classId, assignmentId);
  if (!view) return { ok: false, status: 404, error: "과제를 찾을 수 없어요." };
  if (!view.isOpen) return { ok: false, status: 403, error: "선생님이 과제를 닫았어요." };
  if (!view.passages.some((p) => p.id === input.passageId)) return { ok: false, status: 400, error: "이 과제의 글이 아니에요." };
  if (input.mode === "machine" && !view.canRecord) {
    return { ok: false, status: 403, error: view.classEnabled ? "녹음 동의가 없어서 녹음 결과는 저장할 수 없어요. 스스로 점검으로 읽어 주세요." : "낭독 기능이 꺼져 있어요." };
  }
  const db = await getDb();
  const where = and(
    eq(schema.readAloudAttempts.assignmentId, assignmentId),
    eq(schema.readAloudAttempts.studentId, studentId),
    eq(schema.readAloudAttempts.passageId, input.passageId),
  );
  for (let tries = 0; tries < 5; tries++) {
    const prev = await db.select({ no: schema.readAloudAttempts.attemptNo }).from(schema.readAloudAttempts).where(where);
    if (prev.length >= READ_ALOUD_MAX_ATTEMPTS) return { ok: false, status: 409, error: `이 글은 ${READ_ALOUD_MAX_ATTEMPTS}번까지 연습할 수 있어요. 다른 글을 읽거나 내일 다시 해 보아요.` };
    const attemptNo = prev.reduce((m, r) => Math.max(m, r.no), 0) + 1;
    const inserted = await db
      .insert(schema.readAloudAttempts)
      .values({
        assignmentId,
        studentId,
        passageId: input.passageId,
        attemptNo,
        mode: input.mode,
        readSeconds: input.readSeconds,
        total: input.total,
        read: input.read,
        correct: input.correct,
        flagged: input.flagged,
        cleared: input.cleared,
        inserted: input.inserted,
        wcpm: input.wcpm,
        wcpmAfter: input.wcpmAfter,
        engine: input.engine ?? null,
        modelId: input.modelId ?? null,
        dtype: input.dtype ?? null,
        device: input.device ?? null,
        rtf: input.rtf ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: schema.readAloudAttempts.id });
    if (inserted.length) return { ok: true, attemptNo };
  }
  return { ok: false, status: 409, error: "저장하지 못했어요. 다시 눌러 주세요." };
}

export interface ReadAloudStudentRow {
  studentId: number;
  number: number;
  nickname: string;
  consent: boolean;
  attempts: number;
  passages: PassageSummary[];
}

export interface ReadAloudStatus {
  classEnabled: boolean;
  passageIds: string[];
  asrTier: ReadAloudAsrTier;
  rows: ReadAloudStudentRow[];
}

async function attemptViews(assignmentId: number): Promise<(AttemptView & { id: number })[]> {
  const db = await getDb();
  const t = schema.readAloudAttempts;
  const rows = await db.select().from(t).where(eq(t.assignmentId, assignmentId)).orderBy(asc(t.studentId), asc(t.passageId), asc(t.attemptNo));
  return rows.map((r) => ({
    id: r.id, studentId: r.studentId, passageId: r.passageId, attemptNo: r.attemptNo, mode: r.mode, readSeconds: r.readSeconds,
    total: r.total, read: r.read, correct: r.correct, flagged: r.flagged, cleared: r.cleared, inserted: r.inserted, wcpm: r.wcpm, wcpmAfter: r.wcpmAfter,
  }));
}

/** 교사 현황: 학생별·글별 시도 요약(숫자만) */
export async function readAloudStatus(assignmentId: number, classId: number): Promise<ReadAloudStatus | null> {
  const db = await getDb();
  const [a] = await db.select().from(schema.assignments).where(and(eq(schema.assignments.id, assignmentId), eq(schema.assignments.classId, classId)));
  if (!a || a.kind !== "read-aloud") return null;
  const settings = readAloudSettingsOf(a.settings);
  const [k] = await db.select().from(schema.classes).where(eq(schema.classes.id, classId));
  const students = await db.select().from(schema.students).where(eq(schema.students.classId, classId)).orderBy(asc(schema.students.number));
  const views = await attemptViews(assignmentId);
  const passageIds = settings?.passageIds ?? [];
  return {
    classEnabled: !!k?.readAloudEnabledAt,
    passageIds,
    asrTier: settings?.asrTier ?? "auto",
    rows: students.map((s) => {
      const mine = views.filter((v) => v.studentId === s.id);
      return { studentId: s.id, number: s.number, nickname: s.nickname, consent: s.readAloudConsent, attempts: mine.length, passages: summarizePassages(mine, passageIds) };
    }),
  };
}

/** 교사가 한 학생의 한 글 시도를 모두 지운다(번호는 처음부터 다시 매겨진다). */
export async function deleteAttempts(teacherId: number, assignmentId: number, studentId: number, passageId: string): Promise<Result> {
  const db = await getDb();
  const [row] = await db
    .select({ id: schema.assignments.id })
    .from(schema.assignments)
    .innerJoin(schema.classes, eq(schema.assignments.classId, schema.classes.id))
    .innerJoin(schema.students, and(eq(schema.students.classId, schema.classes.id), eq(schema.students.id, studentId)))
    .where(and(eq(schema.assignments.id, assignmentId), eq(schema.classes.teacherId, teacherId), eq(schema.assignments.kind, "read-aloud")));
  if (!row) return { ok: false, status: 404, error: "찾을 수 없어요." };
  await db
    .delete(schema.readAloudAttempts)
    .where(and(eq(schema.readAloudAttempts.assignmentId, assignmentId), eq(schema.readAloudAttempts.studentId, studentId), eq(schema.readAloudAttempts.passageId, passageId)));
  return { ok: true };
}

/** 연구용 CSV: 시도마다 한 줄, 숫자만(학생은 번호로만) */
export async function readAloudCsv(assignmentId: number, classId: number): Promise<string> {
  const db = await getDb();
  const students = await db.select({ id: schema.students.id, number: schema.students.number }).from(schema.students).where(eq(schema.students.classId, classId));
  const numberOf = new Map(students.map((s) => [s.id, s.number]));
  const t = schema.readAloudAttempts;
  const ids = students.map((s) => s.id);
  const rows = ids.length ? await db.select().from(t).where(and(eq(t.assignmentId, assignmentId), inArray(t.studentId, ids))).orderBy(asc(t.studentId), asc(t.passageId), asc(t.attemptNo)) : [];
  const lines = [READ_ALOUD_CSV_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [
        numberOf.get(r.studentId) ?? "", r.passageId, r.attemptNo, r.mode, r.readSeconds, r.total, r.read, r.correct, r.flagged, r.cleared,
        r.inserted, r.wcpm, r.wcpmAfter, r.engine ?? "", r.modelId ?? "", r.dtype ?? "", r.device ?? "", r.rtf ?? "",
      ].join(","),
    );
  }
  return lines.join("\n") + "\n";
}
