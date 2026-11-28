import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { ownedClass, requireTeacher } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { TeacherHeader } from "@/components/TeacherHeader";
import { resetStudentPin, setReadAloudConsent, setReadAloudConsentAll, setReadAloudEnabled } from "@/app/actions/teacher";
import { getGenre } from "@/core/data/genres";
import { getActivity } from "@/core/grammar";
import { findActivity } from "@/lib/activities";
import { artifactActivity, isArtifactKind } from "@/core/artifact";

export default async function ClassPage({ params }: { params: Promise<{ classId: string }> }) {
  const { teacherId } = await requireTeacher();
  const classId = Number((await params).classId);
  const klass = await ownedClass(teacherId, classId);
  if (!klass) notFound();
  const db = await getDb();
  const [teacher] = await db.select().from(schema.teachers).where(eq(schema.teachers.id, teacherId));
  const students = await db
    .select()
    .from(schema.students)
    .where(eq(schema.students.classId, classId))
    .orderBy(schema.students.number);
  const assignments = await db
    .select()
    .from(schema.assignments)
    .where(eq(schema.assignments.classId, classId))
    .orderBy(desc(schema.assignments.createdAt));

  const enabledAt = klass.readAloudEnabledAt;

  return (
    <>
      <TeacherHeader name={teacher?.displayName ?? ""} crumbs={[{ href: `/teacher/classes/${classId}`, label: klass.name }]} />
      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-8 lg:grid-cols-[1fr_320px]">
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold">
              {klass.name} <span className="text-base font-normal text-stone-500">{klass.grade}학년</span>
            </h1>
            <div className="flex flex-wrap gap-2">
              <Link href={`/teacher/classes/${classId}/discussion`} className="btn-ghost">🚦 토의 말차례 신호등</Link>
              <Link href={`/teacher/classes/${classId}/assignments/new`} className="btn-primary">+ 과제 만들기</Link>
            </div>
          </div>
          {assignments.length === 0 && <p className="card text-stone-600">아직 과제가 없어요.</p>}
          {assignments.map((a) => (
            <Link key={a.id} href={`/teacher/assignments/${a.id}`} className="card block transition hover:shadow-md">
              <div className="flex items-center gap-2 text-sm text-stone-500">
                <span>{isArtifactKind(a.kind)
                  ? (artifactActivity(a.kind)?.title ?? "제작 활동")
                  : a.kind === "read-aloud"
                  ? "낭독 연습"
                  : a.kind === "grammar"
                    ? (getActivity(a.activityId ?? "")?.title ?? "문법·어휘 활동")
                    : a.kind === "reading" || a.kind === "media" || a.kind === "literature" || a.kind === "listening"
                      ? (findActivity(a.activityId ?? "")?.title ?? (a.kind === "media" ? "매체 활동" : a.kind === "literature" ? "문학 활동" : a.kind === "listening" ? "듣기 활동" : "읽기 활동"))
                      : getGenre(a.genreId)?.name}</span>
                <span>·</span>
                <span>{a.standardCodes.map((c) => `[${c}]`).join(" ")}</span>
                {!a.isOpen && <span className="rounded bg-stone-100 px-2 py-0.5 text-xs">닫힘</span>}
              </div>
              <div className="mt-1 text-lg font-bold">{a.title}</div>
              <p className="mt-1 line-clamp-2 text-stone-600">{a.prompt}</p>
            </Link>
          ))}
        </section>

        <aside className="space-y-4">
          <div className="card text-center">
            <div className="text-sm text-stone-500">학생 참여 코드</div>
            <div className="mt-1 font-mono text-4xl font-bold tracking-[0.3em] text-brand-700">{klass.joinCode}</div>
            <p className="mt-2 text-xs text-stone-500">학생은 첫 화면의 ‘학생 입장’에서 이 코드와 자기 번호를 넣고, 별명과 그림 비밀번호를 정해요.</p>
          </div>
          <div className="card space-y-3" data-testid="read-aloud-card">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold">낭독 기능</h2>
              <span className={`rounded px-2 py-0.5 text-xs font-semibold ${enabledAt ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>{enabledAt ? "켜짐" : "꺼짐"}</span>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-xs text-stone-500">
              <li>학생이 소리 내어 읽는 글을 컴퓨터가 들어 보고, 다시 읽어 볼 곳을 알려 줘요.</li>
              <li>소리는 학생 기기 밖으로 나가지 않고, 숫자 결과만 저장해요.</li>
              <li>결과는 연습 참고 지표이고 진단이 아니에요.</li>
            </ul>
            {enabledAt ? (
              <>
                <p className="text-sm text-stone-600">{enabledAt.toLocaleDateString("ko-KR")}에 켰어요.</p>
                <form action={setReadAloudEnabled.bind(null, classId, false)}>
                  <button className="btn-ghost text-sm">낭독 기능 끄기</button>
                </form>
              </>
            ) : (
              <form action={setReadAloudEnabled.bind(null, classId, true)} className="space-y-2">
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="confirmed" required className="mt-1" />
                  <span>학교장 승인과 보호자 동의를 받았어요</span>
                </label>
                <button className="btn-primary text-sm">낭독 기능 켜기</button>
              </form>
            )}
            {enabledAt && (
              <div className="space-y-2 border-t border-black/5 pt-3">
                <div className="text-sm font-semibold">녹음 동의</div>
                <p className="text-xs text-stone-500">동의한 학생만 녹음해서 읽어요. 나머지 학생은 녹음 없이 스톱워치로 재고 어려운 곳을 직접 표시해요.</p>
                <div className="flex gap-2">
                  <form action={setReadAloudConsentAll.bind(null, classId, true)}>
                    <button className="btn-ghost px-3 py-1.5 text-xs">모두 동의로 표시</button>
                  </form>
                  <form action={setReadAloudConsentAll.bind(null, classId, false)}>
                    <button className="btn-ghost px-3 py-1.5 text-xs">모두 해제</button>
                  </form>
                </div>
                <ul className="divide-y divide-black/5 text-sm">
                  {students.map((s) => (
                    <li key={s.id} className="flex items-center justify-between py-1.5">
                      <span>
                        <b className="inline-block w-8">{s.number}</b>
                        {s.nickname}
                      </span>
                      <form action={setReadAloudConsent.bind(null, classId, s.id, !s.readAloudConsent)}>
                        <button
                          aria-pressed={s.readAloudConsent}
                          aria-label={`${s.number}번 녹음 동의`}
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${s.readAloudConsent ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"}`}
                        >
                          {s.readAloudConsent ? "동의함" : "동의 안 함"}
                        </button>
                      </form>
                    </li>
                  ))}
                  {students.length === 0 && <li className="py-2 text-xs text-stone-500">아직 입장한 학생이 없어요.</li>}
                </ul>
              </div>
            )}
          </div>
          <div className="card">
            <h2 className="mb-2 font-bold">학생 ({students.length}명)</h2>
            <p className="mb-3 text-xs text-stone-500">실명은 저장하지 않아요. 번호와 이름 대응표는 선생님이 따로 보관해 주세요.</p>
            <ul className="divide-y divide-black/5 text-sm">
              {students.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2">
                  <span>
                    <b className="inline-block w-8">{s.number}</b>
                    {s.nickname}
                    {s.pinHash === "" && <span className="ml-2 text-xs text-sun-400">비밀번호 재설정 대기</span>}
                  </span>
                  <form action={resetStudentPin.bind(null, classId, s.id)}>
                    <button className="text-xs text-stone-500 underline hover:text-stone-800">그림 비밀번호 초기화</button>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </main>
    </>
  );
}
