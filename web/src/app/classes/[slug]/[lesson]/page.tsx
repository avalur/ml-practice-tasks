import { notFound, redirect } from "next/navigation";
import { findLesson, getAccess, getClassMeta } from "@/lib/classes";

/* /classes/<class>/<lesson> without the /lessons/ segment.
 *
 * The deck lives at /classes/<class>/<lesson>/present.html, so dropping the
 * last part of the slides URL lands here, and people did, on every class. Send
 * them to the lesson page.
 *
 * Only a lesson its page would show is redirected. Anything else is the same
 * 404 the lesson page gives, so this URL cannot confirm that a draft lesson
 * exists. Static segments (homework, lessons, monitor) win over [lesson], so
 * this never shadows them. */
export default async function LessonShortcut({
  params,
}: {
  params: Promise<{ slug: string; lesson: string }>;
}) {
  const { slug, lesson } = await params;
  const cls = await getClassMeta(slug);
  if (!cls || !findLesson(cls, lesson)) notFound();
  const access = await getAccess(slug);
  if (!access.classRow || !access.visible) notFound();
  redirect(`/classes/${slug}/lessons/${lesson}`);
}
