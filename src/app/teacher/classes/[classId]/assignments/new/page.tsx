import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ownedClass, requireTeacher } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { TeacherHeader } from "@/components/TeacherHeader";
import { genresForGrade } from "@/core/data/genres";
import { getStandard } from "@/core/data/standards";
import { activitiesForGrade } from "@/core/grammar";
import { activitiesForGrade as readingActivitiesForGrade } from "@/core/reading";
import { mediaActivitiesForGrade } from "@/core/media";
import { literatureActivitiesForGrade } from "@/core/literature";
import { listeningActivitiesForGrade } from "@/core/listening";
import { artifactActivitiesForGrade } from "@/core/artifact";
import { presentationStandardCode } from "@/core/speaking";
import { READ_ALOUD_PASSAGES, READ_ALOUD_STANDARD, readAloudBandOfGrade } from "@/core/readaloud";
import { NewAssignmentForm } from "./NewAssignmentForm";

export default async function NewAssignment({ params }: { params: Promise<{ classId: string }> }) {
  const { teacherId } = await requireTeacher();
  const classId = Number((await params).classId);
  const klass = await ownedClass(teacherId, classId);
  if (!klass) notFound();
  const db = await getDb();
  const [teacher] = await db.select().from(schema.teachers).where(eq(schema.teachers.id, teacherId));
  const genres = genresForGrade(klass.grade).map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    defaultPrompt: g.defaultPrompt,
    standards: g.standardCodes.map((c) => ({ code: c, statement: getStandard(c)?.statement ?? "" })),
    organizer: g.organizer.map((f) => f.label),
    rubric: g.rubric.map((r) => r.label),
  }));
  const toOption = (x: { id: string; title: string; description: string; standardCode: string; itemIds: string[] }) => ({
    id: x.id,
    title: x.title,
    description: x.description,
    standardCode: x.standardCode,
    statement: getStandard(x.standardCode)?.statement ?? "",
    itemCount: x.itemIds.length,
  });
  const activities = activitiesForGrade(klass.grade).map(toOption);
  const readingActivities = readingActivitiesForGrade(klass.grade).map(toOption);
  const mediaActivities = mediaActivitiesForGrade(klass.grade).map(toOption);
  const literatureActivities = literatureActivitiesForGrade(klass.grade).map(toOption);
  const listeningActivities = listeningActivitiesForGrade(klass.grade).map(toOption);
  const artifactActivities = artifactActivitiesForGrade(klass.grade).map((x) => ({
    kind: x.kind,
    title: x.title,
    description: x.description,
    // 발표 준비는 학급 학년에 맞는 성취기준(3~4학년 4국01-05, 5~6학년 6국01-05)
    standardCode: x.kind === "presentation" ? presentationStandardCode(klass.grade) : x.standardCode,
    statement: getStandard(x.kind === "presentation" ? presentationStandardCode(klass.grade) : x.standardCode)?.statement ?? "",
  }));
  const band = readAloudBandOfGrade(klass.grade);
  const readAloud = {
    enabled: klass.readAloudEnabledAt !== null,
    band,
    standardCode: READ_ALOUD_STANDARD[band],
    statement: getStandard(READ_ALOUD_STANDARD[band])?.statement ?? "",
    // 학급 학년대 글이 먼저 오고, 다른 학년대 글도 고를 수 있다.
    passages: [...READ_ALOUD_PASSAGES]
      .sort((a, b) => Number(b.gradeBand === band) - Number(a.gradeBand === band))
      .map((p) => ({ id: p.id, title: p.title, gradeBand: p.gradeBand, eojeolCount: p.eojeolCount, sameBand: p.gradeBand === band })),
  };
  return (
    <>
      <TeacherHeader
        name={teacher?.displayName ?? ""}
        crumbs={[
          { href: `/teacher/classes/${classId}`, label: klass.name },
          { href: `/teacher/classes/${classId}/assignments/new`, label: "새 과제" },
        ]}
      />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="mb-6 text-2xl font-bold">과제 만들기</h1>
        <NewAssignmentForm classId={classId} genres={genres} activities={activities} readingActivities={readingActivities} mediaActivities={mediaActivities} literatureActivities={literatureActivities} listeningActivities={listeningActivities} artifactActivities={artifactActivities} readAloud={readAloud} />
      </main>
    </>
  );
}
