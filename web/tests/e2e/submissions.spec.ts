import { test, expect } from "@playwright/test";
import {
  draftClass as rawDraftClass,
  signInAs as rawSignInAs,
  isIsolatedDb,
  PUBLISH_SKIP_REASON,
} from "./support/session";
import path from "node:path";
import fs from "node:fs";
import { getStoreIdFromToken } from "../../src/lib/submissions";

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = path.join(__dirname, "..", "..", ".env.local");
  const line = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .find((l) => l.trim().startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL not found in env or .env.local");
  return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
}

function blobToken(): string | null {
  // Set but empty means "no store", exactly as `next start` reads it: Next never
  // overrides a variable that is already defined with the one from .env.local.
  // Falling through to the file here made the test expect a store the server
  // did not have, so the CI setup could not be reproduced locally.
  if (process.env.BLOB_READ_WRITE_TOKEN !== undefined) return process.env.BLOB_READ_WRITE_TOKEN || null;
  const file = path.join(__dirname, "..", "..", ".env.local");
  if (!fs.existsSync(file)) return null;
  const line = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .find((l) => l.trim().startsWith("BLOB_READ_WRITE_TOKEN="));
  if (!line) return null;
  return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
}

/* Everything a test creates is registered here the moment it exists, and torn
 * down in afterEach even when setup throws half-way (e.g. sign-in failing after
 * the scratch class was written). Every dispose() is idempotent. */
const created: Array<() => Promise<unknown>> = [];
async function track<T extends { dispose: () => Promise<void> }>(p: Promise<T>): Promise<T> {
  const v = await p;
  created.push(() => v.dispose());
  return v;
}
const draftClass = (...a: Parameters<typeof rawDraftClass>) => track(rawDraftClass(...a));
const signInAs = (...a: Parameters<typeof rawSignInAs>) => track(rawSignInAs(...a));
test.afterEach(async () => {
  while (created.length) await created.pop()!().catch(() => {});
});

/** Published scratch classes need an isolated DB; on the live one they skip. */
function skipUnlessIsolated() {
  test.skip(!isIsolatedDb(), PUBLISH_SKIP_REASON);
}

async function checkNotebookSubmissionsTableExists(): Promise<boolean> {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl() });
  try {
    await prisma.notebookSubmission.count();
    return true;
  } catch {
    return false;
  } finally {
    await prisma.$disconnect();
  }
}

test.describe("Submission, Download, and Grading Routes", () => {
  test("crossSite requests are refused on all submission mutation endpoints", async ({
    request,
  }) => {
    const crossHeaders = {
      origin: "https://evil.example",
      host: "localhost:3000",
      "content-type": "application/json",
    };

    // 1. Upload token route
    const tokenRes = await request.post("/api/blob/upload-submission-token", {
      headers: crossHeaders,
      data: { clientPayload: JSON.stringify({ classSlug: "test", lessonSlug: "l1", assignmentId: "a1" }) },
    });
    expect(tokenRes.status()).toBe(403);
    const tokenJson = await tokenRes.json();
    expect(tokenJson.error).toMatch(/cross-site/i);

    // 2. Submission create route
    const subRes = await request.post("/api/classes/building-ai-agents/lessons/l02-tools-mcp/submissions", {
      headers: crossHeaders,
      data: { assignmentId: "a1", fileUrl: "https://store.blob.vercel-storage.com/test.ipynb" },
    });
    expect(subRes.status()).toBe(403);
    const subJson = await subRes.json();
    expect(subJson.error).toMatch(/cross-site/i);

    // 3. Teacher grading route
    const gradeRes = await request.post("/api/classes/building-ai-agents/lessons/l02-tools-mcp/submissions/sub-123/grade", {
      headers: crossHeaders,
      data: { grade: 90, feedback: "Good job" },
    });
    expect(gradeRes.status()).toBe(403);
    const gradeJson = await gradeRes.json();
    expect(gradeJson.error).toMatch(/cross-site/i);
  });

  test("route authorization: non-enrolled users and non-teachers are rejected", async ({
    browser,
  }) => {
    skipUnlessIsolated();
    // Scratch class under a unique e2e- slug, published only for the seconds this
    // test runs (a draft is 404 for students) and deleted in finally.
    const draftFixture = await draftClass({
      slug: `e2e-sub-draft-${process.pid}`,
      title: `E2E Sub Draft ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [
          {
            type: "assignment",
            id: "hw-draft",
            title: "Draft Homework",
            maxScore: 100,
          },
        ],
      },
    });

    const teacherCtx = await browser.newContext();
    const teacher = await signInAs(teacherCtx, {
      email: `e2e-sub-teacher-${process.pid}@example.test`,
      name: "E2E Sub Teacher",
      classSlug: draftFixture.slug,
      teacher: true,
    });

    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-sub-student-${process.pid}@example.test`,
      name: "E2E Sub Student",
      classSlug: draftFixture.slug,
    });

    const outsiderCtx = await browser.newContext();
    const outsider = await signInAs(outsiderCtx, {
      email: `e2e-sub-outsider-${process.pid}@example.test`,
      name: "E2E Sub Outsider",
      // Not enrolled in draftFixture
    });

    try {
      // Without a Blob store the token route answers 501 before it looks at anybody.
      const blobConfigured = !!blobToken();

      // (a) Outsider cannot request upload token (returns 403 Forbidden with well-formed body)
      const outsiderTokenRes = await outsiderCtx.request.post("/api/blob/upload-submission-token", {
        data: {
          type: "blob.generate-client-token",
          payload: {
            pathname: `classes/${draftFixture.slug}/${draftFixture.lessonSlug}/submissions/${outsider.userId}/hw-draft/test.ipynb`,
            clientPayload: JSON.stringify({
              classSlug: draftFixture.slug,
              lessonSlug: draftFixture.lessonSlug,
              assignmentId: "hw-draft",
            }),
            multipart: false,
          },
        },
      });
      if (blobConfigured) {
        expect(outsiderTokenRes.status()).toBe(403);
        const outsiderTokenJson = await outsiderTokenRes.json();
        expect(outsiderTokenJson.error).toMatch(/forbidden: not enrolled in this class/i);
      } else {
        expect(outsiderTokenRes.status()).toBe(501);
      }

      // (b) Enrolled student attempting to generate upload token with another user's pathname is refused (403)
      const swapTokenRes = await studentCtx.request.post("/api/blob/upload-submission-token", {
        data: {
          type: "blob.generate-client-token",
          payload: {
            pathname: `classes/${draftFixture.slug}/${draftFixture.lessonSlug}/submissions/${outsider.userId}/hw-draft/test.ipynb`,
            clientPayload: JSON.stringify({
              classSlug: draftFixture.slug,
              lessonSlug: draftFixture.lessonSlug,
              assignmentId: "hw-draft",
            }),
            multipart: false,
          },
        },
      });
      if (blobConfigured) {
        expect(swapTokenRes.status()).toBe(403);
        const swapTokenJson = await swapTokenRes.json();
        expect(swapTokenJson.error).toMatch(/pathname must sit under/i);
      } else {
        expect(swapTokenRes.status()).toBe(501);
      }

      // (c) Non-teacher cannot grade (teachers only, returns 403)
      const studentGradeRes = await studentCtx.request.post(
        `/api/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}/submissions/sub-fake/grade`,
        { data: { grade: 90, feedback: "Attempted self-grade" } },
      );
      expect(studentGradeRes.status()).toBe(403);
      const studentGradeJson = await studentGradeRes.json();
      expect(studentGradeJson.error).toMatch(/teachers only/i);

      // (d) Outsider cannot download student submission (returns 404)
      const outsiderDownloadRes = await outsiderCtx.request.get(
        `/api/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}/submissions/sub-fake/download`,
      );
      expect(outsiderDownloadRes.status()).toBe(404);
    } finally {
      await teacher.dispose();
      await teacherCtx.close();
      await student.dispose();
      await studentCtx.close();
      await outsider.dispose();
      await outsiderCtx.close();
      await draftFixture.dispose();
    }
  });

  test("teacher UI: homework matrix renders assignment columns and review modal for not-submitted student", async ({
    browser,
  }) => {
    const tableExists = await checkNotebookSubmissionsTableExists();
    test.skip(
      !tableExists,
      "NotebookSubmission table is not pushed to the live database (run prisma db push to enable)",
    );

    const draftFixture = await draftClass({
      slug: `e2e-matrix-${process.pid}`,
      title: `E2E Matrix ${process.pid}`,
      lesson: "l01-scratch",
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [
          {
            type: "assignment",
            id: "matrix-agent",
            title: "Matrix ReAct Agent",
            maxScore: 100,
          },
        ],
      },
    });

    const teacherCtx = await browser.newContext();
    const teacher = await signInAs(teacherCtx, {
      email: `e2e-matrix-teacher-${process.pid}@example.test`,
      name: "E2E Matrix Teacher",
      classSlug: draftFixture.slug,
      teacher: true,
    });

    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-matrix-student-${process.pid}@example.test`,
      name: "E2E Matrix Student",
      classSlug: draftFixture.slug,
    });

    try {
      const page = await teacherCtx.newPage();
      await page.goto(`/classes/${draftFixture.slug}/homework?lesson=${draftFixture.lessonSlug}`);

      // Verify page loaded and assignment column header exists
      await expect(page.getByRole("heading", { name: "Lesson 1. Scratch" })).toBeVisible();
      await expect(page.getByRole("columnheader", { name: /Matrix ReAct Agent|matrix-agent/i })).toBeVisible();

      // Find the student's assignment cell
      const cell = page.getByTestId(`sub-cell-${student.userId}-matrix-agent`);
      await expect(cell).toBeVisible();
      await expect(cell).toHaveText("·");

      // Click cell to open review modal
      await cell.click();

      // Verify modal elements
      const modal = page.getByRole("dialog");
      await expect(modal).toBeVisible();
      await expect(modal.getByRole("heading", { name: /Matrix ReAct Agent/i })).toBeVisible();
      await expect(modal.getByText("Not Submitted", { exact: true })).toBeVisible();
      await expect(modal.getByText("E2E Matrix Student")).toBeVisible();
      await expect(modal.getByText(/has not submitted a notebook for this assignment yet/i)).toBeVisible();

      // Close modal
      await page.getByTestId("submission-cancel-btn").click();
      await expect(modal).toHaveCount(0);
    } finally {
      await teacher.dispose();
      await teacherCtx.close();
      await student.dispose();
      await studentCtx.close();
      await draftFixture.dispose();
    }
  });

  test("teacher grading UI: optimistic update with delayed response, failure rollback, and success confirmation", async ({
    browser,
  }) => {
    const tableExists = await checkNotebookSubmissionsTableExists();
    test.skip(
      !tableExists,
      "NotebookSubmission table is not pushed to the live database (run prisma db push to enable)",
    );

    const draftFixture = await draftClass({
      slug: `e2e-rollback-${process.pid}`,
      title: `E2E Rollback ${process.pid}`,
      lesson: "l01-scratch",
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [
          {
            type: "assignment",
            id: "rollback-agent",
            title: "Rollback ReAct Agent",
            maxScore: 100,
          },
        ],
      },
    });

    const teacherCtx = await browser.newContext();
    const teacherEmail = `e2e-rollback-teacher-${process.pid}@example.test`;
    const teacher = await signInAs(teacherCtx, {
      email: teacherEmail,
      name: "E2E Rollback Teacher",
      classSlug: draftFixture.slug,
      teacher: true,
    });

    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-rollback-student-${process.pid}@example.test`,
      name: "E2E Rollback Student",
      classSlug: draftFixture.slug,
    });

    const { PrismaClient } = await import("@prisma/client");
    const prismaLive = new PrismaClient({ datasourceUrl: databaseUrl() });
    let scratchSubId: string | null = null;
    let clsRowId: string | null = null;

    try {
      const clsRow = await prismaLive.class.findUniqueOrThrow({
        where: { slug: draftFixture.slug },
        select: { id: true },
      });
      clsRowId = clsRow.id;

      // Seed real scratch submission in DB so the table matrix renders "Review" naturally without backdoor
      const created = await prismaLive.notebookSubmission.create({
        data: {
          userId: student.userId,
          classId: clsRow.id,
          lessonSlug: draftFixture.lessonSlug,
          assignmentId: "rollback-agent",
          fileUrl: `https://mock.blob.vercel-storage.com/classes/${draftFixture.slug}/scratch-${student.userId}.ipynb`,
          fileName: "scratch.ipynb",
          fileBytes: 2048,
          status: "submitted",
          maxGrade: 100,
        },
      });
      scratchSubId = created.id;

      const page = await teacherCtx.newPage();

      // Set up delayed route for 500 error
      let releaseRoute: (() => void) | null = null;
      let routeWait = new Promise<void>((resolve) => {
        releaseRoute = resolve;
      });

      await page.route("**/submissions/**/grade", async (route) => {
        if (releaseRoute) {
          await routeWait;
        }
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Database offline: simulated failure" }),
        });
      });

      // Load homework page
      await page.goto(`/classes/${draftFixture.slug}/homework?lesson=${draftFixture.lessonSlug}`);

      const subCell = page.getByTestId(`sub-cell-${student.userId}-rollback-agent`);
      await expect(subCell).toBeVisible();
      await expect(subCell).toHaveText("Review");

      // Open review modal
      await subCell.click();
      const modal = page.getByRole("dialog");
      await expect(modal).toBeVisible();

      // Verify tabs have accessible roles
      const writeTab = page.getByTestId("feedback-tab-write");
      const previewTab = page.getByTestId("feedback-tab-preview");
      await expect(writeTab).toHaveAttribute("role", "tab");
      await expect(writeTab).toHaveAttribute("aria-selected", "true");
      await expect(previewTab).toHaveAttribute("role", "tab");
      await expect(previewTab).toHaveAttribute("aria-selected", "false");

      // Type grade and feedback
      await page.getByTestId("submission-grade-input").fill("88");
      await page.getByTestId("submission-feedback-input").fill("**Needs improvement** on step 3.");
      // The feedback box spans the form like the score field above it (it once
      // shrank to its 20-column default inside the tab panel).
      const fieldWidth = await page.getByTestId("submission-grade-input").evaluate(
        (el) => el.getBoundingClientRect().width,
      );
      const feedbackWidth = await page.getByTestId("submission-feedback-input").evaluate(
        (el) => el.getBoundingClientRect().width,
      );
      expect(feedbackWidth).toBeGreaterThan(fieldWidth - 2);

      // Check preview
      await previewTab.click();
      await expect(
        page.getByTestId("submission-feedback-preview").locator("strong"),
      ).toHaveText("Needs improvement");
      await writeTab.click();

      // Submit form
      const saveBtn = page.getByTestId("submission-save-grade-btn");
      await saveBtn.click();

      // PROVE INTERMEDIATE OPTIMISTIC STATE: while request is delayed in-flight, cell immediately shows 88/100!
      await expect(subCell).toHaveText("88/100");

      // Release route to let 500 error complete
      releaseRoute!();

      // PROVE ROLLBACK: server returned 500, so cell rolls back to "Review"!
      await expect(subCell).toHaveText("Review");

      // Modal MUST remain open and display the visible error
      await expect(modal).toBeVisible();
      const errorMsg = page.getByTestId("submission-grade-error");
      await expect(errorMsg).toBeVisible();
      await expect(errorMsg).toHaveText("Database offline: simulated failure");

      // Typed inputs MUST NOT be wiped out
      await expect(page.getByTestId("submission-grade-input")).toHaveValue("88");
      await expect(page.getByTestId("submission-feedback-input")).toHaveValue(
        "**Needs improvement** on step 3.",
      );

      // Save button must be re-enabled for retry
      await expect(saveBtn).toBeEnabled();

      // Now test SUCCESS path with delayed response
      let releaseSuccess: (() => void) | null = null;
      const successWait = new Promise<void>((resolve) => {
        releaseSuccess = resolve;
      });

      await page.unroute("**/submissions/**/grade");
      await page.route("**/submissions/**/grade", async (route) => {
        if (releaseSuccess) {
          await successWait;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            submission: {
              id: scratchSubId,
              userId: student.userId,
              classId: clsRowId,
              lessonSlug: draftFixture.lessonSlug,
              assignmentId: "rollback-agent",
              fileUrl: `https://mock.blob.vercel-storage.com/classes/${draftFixture.slug}/scratch-${student.userId}.ipynb`,
              fileName: "scratch.ipynb",
              fileBytes: 2048,
              submittedAt: new Date().toISOString(),
              status: "graded",
              grade: 88,
              maxGrade: 100,
              feedback: "**Needs improvement** on step 3.",
              gradedBy: teacherEmail,
              gradedAt: new Date().toISOString(),
            },
          }),
        });
      });

      // Submit again
      await saveBtn.click();

      // PROVE INTERMEDIATE OPTIMISTIC STATE on second submit
      await expect(subCell).toHaveText("88/100");

      // Release success route
      releaseSuccess!();

      // PROVE SUCCESS: cell stays 88/100 and modal closes
      await expect(subCell).toHaveText("88/100");
      await expect(modal).toHaveCount(0);

      await page.close();
    } finally {
      if (scratchSubId) {
        await prismaLive.notebookSubmission.deleteMany({
          where: { id: scratchSubId },
        });
      }
      await prismaLive.$disconnect();
      await teacher.dispose();
      await teacherCtx.close();
      await student.dispose();
      await studentCtx.close();
      await draftFixture.dispose();
    }
  });

  test("database-backed grading and regression for duplicate submissions (when table exists)", async ({
    browser,
  }) => {
    skipUnlessIsolated();
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: databaseUrl() });

    let tableExists = false;
    try {
      await prisma.notebookSubmission.count();
      tableExists = true;
    } catch {
      tableExists = false;
    } finally {
      await prisma.$disconnect();
    }

    test.skip(
      !tableExists,
      "NotebookSubmission table is not pushed to the live database (run prisma db push to enable)",
    );

    const draftFixture = await draftClass({
      slug: `e2e-grade-db-${process.pid}`,
      title: `E2E Grade DB ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [
          {
            type: "assignment",
            id: "scratch-react-agent",
            title: "Build a ReAct Agent from Scratch",
            maxScore: 100,
          },
        ],
      },
    });

    const teacherCtx = await browser.newContext();
    const teacher = await signInAs(teacherCtx, {
      email: `e2e-grade-teacher-${process.pid}@example.test`,
      name: "E2E Grade Teacher",
      classSlug: draftFixture.slug,
      teacher: true,
    });

    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-grade-student-${process.pid}@example.test`,
      name: "E2E Grade Student",
      classSlug: draftFixture.slug,
    });

    const otherStudentCtx = await browser.newContext();
    const otherStudent = await signInAs(otherStudentCtx, {
      email: `e2e-grade-other-${process.pid}@example.test`,
      name: "E2E Other Student",
      classSlug: draftFixture.slug,
    });

    const prismaLive = new PrismaClient({ datasourceUrl: databaseUrl() });
    let submissionId: string | null = null;
    try {
      // Enrolled student generates token for their own pathname (positive case: returns 200 with clientToken)
      const validTokenRes = await studentCtx.request.post("/api/blob/upload-submission-token", {
        data: {
          type: "blob.generate-client-token",
          payload: {
            pathname: `classes/${draftFixture.slug}/${draftFixture.lessonSlug}/submissions/${student.userId}/scratch-react-agent/test.ipynb`,
            clientPayload: JSON.stringify({
              classSlug: draftFixture.slug,
              lessonSlug: draftFixture.lessonSlug,
              assignmentId: "scratch-react-agent",
            }),
            multipart: false,
          },
        },
      });
      const validText = await validTokenRes.text();
      if (blobToken()) {
        expect(validTokenRes.status(), `validTokenRes: ${validText}`).toBe(200);
        expect(JSON.parse(validText).clientToken).toBeDefined();
      } else {
        expect(validTokenRes.status(), `validTokenRes: ${validText}`).toBe(501);
      }

      const clsRow = await prismaLive.class.findUniqueOrThrow({ where: { slug: draftFixture.slug } });
      const storeId = getStoreIdFromToken(blobToken()) ?? "ltlwiewbm3wq0yac";
      const fileUrl = `https://${storeId}.private.blob.vercel-storage.com/classes/${draftFixture.slug}/${draftFixture.lessonSlug}/submissions/${student.userId}/scratch-react-agent/notebook.ipynb`;
      const created = await prismaLive.notebookSubmission.create({
        data: {
          userId: student.userId,
          classId: clsRow.id,
          lessonSlug: draftFixture.lessonSlug,
          assignmentId: "scratch-react-agent",
          fileUrl,
          fileName: "notebook.ipynb",
          fileBytes: 1024,
          status: "submitted",
          maxGrade: 100,
        },
      });
      submissionId = created.id;

      // Other student tries to download: must return 404
      const otherDownload = await otherStudentCtx.request.get(
        `/api/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}/submissions/${submissionId}/download`,
      );
      expect(otherDownload.status()).toBe(404);

      // Teacher reviews and grades via homework matrix UI
      const page = await teacherCtx.newPage();
      await page.goto(`/classes/${draftFixture.slug}/homework?lesson=${draftFixture.lessonSlug}`);

      const subCell = page.getByTestId(`sub-cell-${student.userId}-scratch-react-agent`);
      await expect(subCell).toBeVisible();
      await expect(subCell).toHaveText("Review");

      // Open review modal
      await subCell.click();
      const modal = page.getByRole("dialog");
      await expect(modal).toBeVisible();
      await expect(modal.getByText("Submitted · Awaiting Review")).toBeVisible();

      // Download button check
      const dlBtn = page.getByTestId("submission-download-btn");
      await expect(dlBtn).toBeVisible();
      await expect(dlBtn).toHaveAttribute(
        "href",
        `/api/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}/submissions/${created.id}/download`,
      );

      // Input grade and feedback
      await page.getByTestId("submission-grade-input").fill("95");
      await page.getByTestId("submission-feedback-input").fill("**Excellent** implementation!");

      // Markdown preview
      await page.getByTestId("feedback-tab-preview").click();
      await expect(page.getByTestId("submission-feedback-preview").locator("strong")).toHaveText("Excellent");
      await page.getByTestId("feedback-tab-write").click();

      // Save grade
      await page.getByTestId("submission-save-grade-btn").click();

      // Verify optimistic update on table cell
      await expect(modal).toHaveCount(0);
      await expect(subCell).toHaveText("95/100");
      await page.close();

      // Student views feedback in their cabinet (the old /profile?tab=notebooks
      // link redirects to /profile/assignments)
      const studentPage = await studentCtx.newPage();
      await studentPage.goto("/profile?tab=notebooks");
      await expect(studentPage).toHaveURL(/\/profile\/assignments$/);
      await expect(studentPage.getByTestId("notebook-assignment-list")).toBeVisible();
      const profCard = studentPage.getByTestId("assignment-card-scratch-react-agent");
      await expect(profCard).toBeVisible();
      await expect(profCard.getByTestId("card-grade-badge")).toHaveText("Graded: 95/100");
      await expect(profCard.getByTestId("feedback-content").locator("strong")).toHaveText("Excellent");
      await expect(profCard.getByTestId("download-submission-link")).toBeVisible();
      await expect(profCard.getByTestId("notebook-dropzone")).toBeVisible();

      // Student views feedback on lesson page
      await studentPage.goto(`/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}`);
      const lessonCard = studentPage.getByTestId("assignment-scratch-react-agent");
      await expect(lessonCard).toBeVisible();
      await expect(lessonCard.getByTestId("lesson-grade-badge")).toHaveText("Graded: 95/100");
      await expect(lessonCard.getByTestId("feedback-content").locator("strong")).toHaveText("Excellent");
      await expect(lessonCard.getByTestId("download-submission-link")).toBeVisible();
      await expect(lessonCard.getByTestId("notebook-dropzone")).toBeVisible();
      await studentPage.close();

      // Regression for duplicate submission: student submitting same URL idempotently returns 200 without deletion
      const duplicateRes = await studentCtx.request.post(
        `/api/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}/submissions`,
        {
          data: {
            assignmentId: "scratch-react-agent",
            fileUrl: created.fileUrl,
            fileName: "notebook.ipynb",
          },
        },
      );
      expect(duplicateRes.status()).toBe(200);
      const dupJson = await duplicateRes.json();
      expect(dupJson.submission.id).toBe(created.id);

      // Verify row in DB is still intact
      const fresh = await prismaLive.notebookSubmission.findUnique({ where: { id: created.id } });
      expect(fresh?.fileUrl).toBe(created.fileUrl);

      // Upload tokens remain available after the first version has been submitted.
      const alreadySubRes = await studentCtx.request.post("/api/blob/upload-submission-token", {
        data: {
          type: "blob.generate-client-token",
          payload: {
            pathname: `classes/${draftFixture.slug}/${draftFixture.lessonSlug}/submissions/${student.userId}/scratch-react-agent/retry.ipynb`,
            clientPayload: JSON.stringify({
              classSlug: draftFixture.slug,
              lessonSlug: draftFixture.lessonSlug,
              assignmentId: "scratch-react-agent",
            }),
            multipart: false,
          },
        },
      });
      // Without a store the token route answers 501; with one, another version is allowed.
      if (blobToken()) {
        expect(alreadySubRes.status()).toBe(200);

        const resubmitPage = await studentCtx.newPage();
        await resubmitPage.goto(`/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}`);
        const resubmitCard = resubmitPage.getByTestId("assignment-scratch-react-agent");
        await expect(resubmitCard.getByTestId("grade-badge")).toHaveText("Graded · 95 / 100 pts");
        await resubmitCard.getByTestId("notebook-file-input").setInputFiles({
          name: "updated.ipynb",
          mimeType: "application/x-ipynb+json",
          buffer: Buffer.from('{"cells":[{"cell_type":"code"}],"metadata":{}}'),
        });
        await resubmitCard.getByTestId("submit-notebook-btn").click();
        await expect(resubmitCard.getByTestId("status-badge")).toHaveText(
          "Submitted · Awaiting Review",
        );
        await expect(resubmitCard.getByTestId("grade-badge")).toHaveCount(0);

        const replaced = await prismaLive.notebookSubmission.findUnique({
          where: {
            userId_classId_lessonSlug_assignmentId: {
              userId: student.userId,
              classId: clsRow.id,
              lessonSlug: draftFixture.lessonSlug,
              assignmentId: "scratch-react-agent",
            },
          },
        });
        if (!replaced) throw new Error("replacement submission was not recorded");
        expect(replaced.id).not.toBe(created.id);
        expect(replaced.fileUrl).not.toBe(created.fileUrl);
        expect(replaced.fileName).toBe("updated.ipynb");
        expect(replaced.status).toBe("submitted");
        expect(replaced.grade).toBeNull();
        expect(replaced.feedback).toBeNull();
        expect(replaced.gradedBy).toBeNull();
        expect(replaced.gradedAt).toBeNull();
        submissionId = replaced.id;

        // A stale grading request addresses the old ID and cannot grade the new version.
        const staleGrade = await teacherCtx.request.post(
          `/api/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}/submissions/${created.id}/grade`,
          { data: { grade: 90, feedback: "stale review" } },
        );
        expect(staleGrade.status()).toBe(404);
        const stillCurrent = await prismaLive.notebookSubmission.findUnique({
          where: { id: replaced.id },
        });
        expect(stillCurrent?.grade).toBeNull();
        expect(stillCurrent?.status).toBe("submitted");
        await resubmitPage.close();
      } else {
        expect(alreadySubRes.status()).toBe(501);
      }
    } finally {
      if (submissionId) {
        await prismaLive.notebookSubmission.deleteMany({ where: { id: submissionId } });
      }
      await prismaLive.$disconnect();
      await teacher.dispose();
      await teacherCtx.close();
      await student.dispose();
      await studentCtx.close();
      await otherStudent.dispose();
      await otherStudentCtx.close();
      await draftFixture.dispose();
    }
  });

  /* "View" renders the submitted .ipynb as a page, so a teacher can skim it in a
   * tab instead of downloading it. The notebook is the student's content, so
   * the test plants script in it and checks it stays inert at both layers: the
   * sanitizer (nothing executable in the HTML) and the sandbox CSP (opaque
   * origin, no script). Needs a real Blob store: the route reads the file. */
  test("a submitted notebook opens rendered in a sandboxed tab for its author and the teacher only", async ({
    browser,
  }) => {
    skipUnlessIsolated();
    test.skip(!(await checkNotebookSubmissionsTableExists()), "NotebookSubmission table is not pushed");
    const token = blobToken();
    test.skip(!token, "no Blob store configured (BLOB_READ_WRITE_TOKEN)");

    const fixture = await draftClass({
      slug: `e2e-nbview-${process.pid}`,
      title: `E2E Notebook View ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: { due: "2026-12-20T23:59:00Z", items: [{ type: "assignment", id: "hw1", title: "Homework 1", maxScore: 10 }] },
    });
    const teacherCtx = await browser.newContext();
    await signInAs(teacherCtx, {
      email: `e2e-nbview-teacher-${process.pid}@example.test`, name: "E2E View Teacher",
      classSlug: fixture.slug, teacher: true,
    });
    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-nbview-student-${process.pid}@example.test`, name: "E2E View Student",
      classSlug: fixture.slug,
    });
    const otherCtx = await browser.newContext();
    await signInAs(otherCtx, {
      email: `e2e-nbview-other-${process.pid}@example.test`, name: "E2E View Other",
      classSlug: fixture.slug,
    });

    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const notebook = {
      nbformat: 4, nbformat_minor: 5,
      metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" }, language_info: { name: "python" } },
      cells: [
        { cell_type: "markdown", metadata: {}, source: ["# Gradient check\n", "We minimise $L(w) = \\|Xw - y\\|^2$.\n",
          '<img src="x" onerror="document.title=\'pwned-md\'">'] },
        { cell_type: "code", execution_count: 1, metadata: {}, source: ["import numpy as np\n", "print('loss', 0.25)"],
          outputs: [{ output_type: "stream", name: "stdout", text: ["loss 0.25\n"] }] },
        { cell_type: "code", execution_count: 2, metadata: {}, source: "df.head()",
          outputs: [
            { output_type: "execute_result", execution_count: 2, metadata: {},
              data: { "text/html": '<table class="dataframe"><tr><th>w</th></tr><tr><td>0.5</td></tr></table>', "text/plain": "w 0.5" } },
            { output_type: "display_data", metadata: {}, data: { "image/png": png, "text/plain": "<Figure>" } },
            { output_type: "display_data", metadata: {},
              data: { "text/html": "<script>document.title='pwned-out'</script>", "text/plain": "<widget>" } },
          ] },
      ],
    };

    const { put, del } = await import("@vercel/blob");
    const pathname = `classes/${fixture.slug}/${fixture.lessonSlug}/submissions/${student.userId}/hw1/gradient.ipynb`;
    const blob = await put(pathname, JSON.stringify(notebook), {
      access: "private", token: token!, contentType: "application/x-ipynb+json", allowOverwrite: true,
    });
    created.push(() => del(blob.url, { token: token! }));

    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: databaseUrl() });
    created.push(() => prisma.$disconnect());
    const cls = await prisma.class.findUniqueOrThrow({ where: { slug: fixture.slug } });
    const submission = await prisma.notebookSubmission.create({
      data: {
        userId: student.userId, classId: cls.id, lessonSlug: fixture.lessonSlug, assignmentId: "hw1",
        fileUrl: blob.url, fileName: "gradient.ipynb", fileBytes: 2048, status: "submitted", maxGrade: 10,
      },
    });
    created.push(() => prisma.notebookSubmission.deleteMany({ where: { id: submission.id } }));
    const viewPath = `/api/classes/${fixture.slug}/lessons/${fixture.lessonSlug}/submissions/${submission.id}/view`;

    // Another student of the same class: 404, exactly like a missing submission.
    expect((await otherCtx.request.get(viewPath)).status()).toBe(404);
    expect((await otherCtx.request.get(viewPath.replace(submission.id, "nope"))).status()).toBe(404);

    // The author sees it, with the sandbox header and nothing executable inside.
    const res = await studentCtx.request.get(viewPath);
    expect(res.status()).toBe(200);
    const csp = res.headers()["content-security-policy"] ?? "";
    expect(csp).toMatch(/^sandbox /);
    expect(csp).not.toContain("allow-scripts");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("default-src 'none'");
    const body = await res.text();
    expect(body).not.toMatch(/<script|onerror|pwned/);
    expect(body).toContain("E2E View Student");

    // The student's own card links to it.
    const studentPage = await studentCtx.newPage();
    await studentPage.goto(`/classes/${fixture.slug}/lessons/${fixture.lessonSlug}`);
    await expect(studentPage.getByTestId("view-submission-link")).toHaveAttribute("href", viewPath);

    // The teacher opens it from the review modal: a new tab with the rendered notebook.
    const page = await teacherCtx.newPage();
    await page.goto(`/classes/${fixture.slug}/homework?lesson=${fixture.lessonSlug}`);
    await page.getByTestId(`sub-cell-${student.userId}-hw1`).click();
    const viewBtn = page.getByTestId("submission-view-btn");
    await expect(viewBtn).toHaveAttribute("target", "_blank");
    const [tab] = await Promise.all([page.context().waitForEvent("page"), viewBtn.click()]);
    await tab.waitForLoadState();
    await expect(tab).toHaveTitle("gradient.ipynb");
    await expect(tab.getByRole("heading", { name: "Gradient check" })).toBeVisible();
    await expect(tab.locator("math").first()).toBeAttached();
    await expect(tab.getByText("In[1]:")).toBeVisible();
    await expect(tab.locator("pre.nb-stream")).toHaveText("loss 0.25\n");
    await expect(tab.locator("table.dataframe td")).toHaveText("0.5");
    await expect(tab.locator('.nb-image img[src^="data:image/png;base64,"]')).toBeVisible();
    await expect(tab.getByText("Interactive output")).toBeVisible();
    // Opaque origin: even a script that did slip through could not reach the site.
    expect(await tab.evaluate(() => self.origin)).toBe("null");
    await expect(tab).not.toHaveTitle(/pwned/);
  });

  /* An assignment with `accept: ["pdf"]` (the case-study / debate homework):
   * the student hands in slides as a PDF through the same uploader, the teacher
   * grades it in the same modal, and "Open PDF" sends the browser to the Blob
   * store rather than rendering anything on this origin. Runs the real upload,
   * so it needs a Blob store — and, locally, no repo-root `.vercel` (OIDC). */
  test("a PDF assignment: upload slides, grade them, open them from the store", async ({ browser }) => {
    skipUnlessIsolated();
    test.skip(!(await checkNotebookSubmissionsTableExists()), "NotebookSubmission table is not pushed");
    const token = blobToken();
    test.skip(!token, "no Blob store configured (BLOB_READ_WRITE_TOKEN)");

    const fixture = await draftClass({
      slug: `e2e-pdf-${process.pid}`,
      title: `E2E PDF ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: {
        due: "2026-12-22T23:59",
        items: [{
          type: "assignment", id: "case-study", title: "Case Study or Tech Debate",
          templateHref: "/classes/building-ai-agents/l07-case-studies-and-debates/present.html",
          maxScore: 100, accept: ["pdf"],
        }],
      },
    });
    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-pdf-student-${process.pid}@example.test`, name: "E2E PDF Student",
      classSlug: fixture.slug,
    });
    const teacherCtx = await browser.newContext();
    await signInAs(teacherCtx, {
      email: `e2e-pdf-teacher-${process.pid}@example.test`, name: "E2E PDF Teacher",
      classSlug: fixture.slug, teacher: true,
    });

    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: databaseUrl() });
    created.push(() => prisma.$disconnect());
    const { del } = await import("@vercel/blob");
    created.push(async () => {
      const rows = await prisma.notebookSubmission.findMany({ where: { userId: student.userId } });
      for (const r of rows) await del(r.fileUrl, { token: token! }).catch(() => {});
      await prisma.notebookSubmission.deleteMany({ where: { userId: student.userId } });
    });

    const page = await studentCtx.newPage();
    await page.goto(`/classes/${fixture.slug}/lessons/${fixture.lessonSlug}`);
    const card = page.getByTestId("assignment-case-study");
    await expect(card.getByTestId("template-link")).toHaveText("Open the brief ↗");
    await expect(card.getByTestId("notebook-dropzone")).toContainText("PDF (.pdf) only");
    const input = card.getByTestId("notebook-file-input");
    await expect(input).toHaveAttribute("accept", ".pdf,application/pdf");

    // A notebook is refused before anything is uploaded.
    await input.setInputFiles({ name: "solution.ipynb", mimeType: "application/x-ipynb+json", buffer: Buffer.from("{}") });
    await expect(card.getByTestId("upload-error")).toHaveText("Only PDF (.pdf) files are accepted.");

    // A PDF goes all the way: token, Blob, the database row.
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await input.setInputFiles({ name: "Talk Slides.pdf", mimeType: "application/pdf", buffer: pdf });
    await expect(card.getByTestId("submit-notebook-btn")).toHaveText("Submit PDF (.pdf)");
    await card.getByTestId("submit-notebook-btn").click();
    await expect(card.getByTestId("status-badge")).toHaveText(/Submitted/);
    await expect(card.getByTestId("download-submission-link")).toHaveText("Download .pdf");

    const row = await prisma.notebookSubmission.findFirstOrThrow({ where: { userId: student.userId } });
    expect(row.fileName).toBe("Talk_Slides.pdf");
    expect(new URL(row.fileUrl).pathname).toMatch(/\/case-study\/Talk_Slides[^/]*\.pdf$/);

    // "View" on a PDF is a redirect to the store — inline, not a download.
    const viewPath = `/api/classes/${fixture.slug}/lessons/${fixture.lessonSlug}/submissions/${row.id}/view`;
    const view = await studentCtx.request.get(viewPath, { maxRedirects: 0 });
    expect(view.status()).toBe(307);
    const location = new URL(view.headers()["location"]);
    expect(location.hostname).toMatch(/\.blob\.vercel-storage\.com$/);
    expect(location.searchParams.has("download")).toBe(false);

    // The teacher grades it in the same modal.
    const tpage = await teacherCtx.newPage();
    await tpage.goto(`/classes/${fixture.slug}/homework?lesson=${fixture.lessonSlug}`);
    await tpage.getByTestId(`sub-cell-${student.userId}-case-study`).click();
    await expect(tpage.getByText("PDF (.pdf)", { exact: false })).toBeVisible();
    await expect(tpage.getByTestId("submission-view-btn")).toHaveText("Open PDF ↗");
    await expect(tpage.getByTestId("submission-download-btn")).toHaveText("Download .pdf");
    await tpage.getByTestId("submission-grade-input").fill("87");
    await tpage.getByTestId("submission-feedback-input").fill("Strong **architecture** diagram; cite the benchmark.");
    // The cell updates optimistically, so wait for the server's answer itself.
    const [graded] = await Promise.all([
      tpage.waitForResponse((r) => r.url().endsWith(`/submissions/${row.id}/grade`)),
      tpage.getByTestId("submission-save-grade-btn").click(),
    ]);
    expect(graded.status()).toBe(200);
    await expect(tpage.getByTestId(`sub-cell-${student.userId}-case-study`)).toHaveText("87/100");

    // And the student sees the grade and the comment.
    await page.reload();
    await expect(card.getByTestId("grade-badge")).toHaveText(/87 \/ 100/);
    await expect(card.getByTestId("feedback-content").locator("strong")).toHaveText("architecture");
  });

  test("student cabinet links to Assignments and handles the unenrolled state", async ({
    browser,
  }) => {
    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-nb-student-${process.pid}@example.test`,
      name: "E2E Notebook Student",
    });

    try {
      const page = await studentCtx.newPage();
      await page.goto("/profile");

      // The cabinet's sidebar links to its Assignments page
      const nbLink = page.locator(".profile-nav").getByRole("link", { name: "Assignments" });
      await expect(nbLink).toBeVisible();
      await expect(nbLink).toHaveAttribute("href", "/profile/assignments");

      await nbLink.click();
      await expect(page).toHaveURL(/\/profile\/assignments$/);
      await expect(page.getByRole("heading", { name: "Assignments" })).toBeVisible();
      await expect(page.getByText(/Not enrolled in any classes yet/)).toBeVisible();
      await page.close();
    } finally {
      await student.dispose();
      await studentCtx.close();
    }
  });

  test("lesson page displays homework assignment card with title and status", async ({
    page,
  }) => {
    await page.goto("/classes/building-ai-agents/lessons/l06-production-engineering");
    const asgCard = page.getByTestId("assignment-intro-react-agent");
    await expect(asgCard).toBeVisible();
    await expect(asgCard.getByText("Build a ReAct Agent from Scratch")).toBeVisible();
    await expect(asgCard.getByText("100 pts")).toBeVisible();
    await expect(asgCard.getByText("assignment")).toBeVisible();

    // Unauthenticated user sees sign in prompt
    await expect(asgCard.getByText("Sign in to submit your solution notebook.")).toBeVisible();
  });

  test("NotebookUploader UI: teacher sees notice, student sees dropzone and client-side file validation", async ({
    browser,
  }) => {
    skipUnlessIsolated();
    test.skip(
      !(await checkNotebookSubmissionsTableExists()),
      "NotebookSubmission table is not pushed to this database (run prisma db push to enable)",
    );
    const draftFixture = await draftClass({
      slug: `e2e-mock-ui-${process.pid}`,
      title: `E2E Mock UI ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [
          {
            type: "assignment",
            id: "mock-agent",
            title: "Mock ReAct Agent",
            maxScore: 100,
          },
        ],
      },
    });

    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-mock-student-${process.pid}@example.test`,
      name: "E2E Mock Student",
      classSlug: draftFixture.slug,
    });

    const teacherCtx = await browser.newContext();
    const teacher = await signInAs(teacherCtx, {
      email: `e2e-mock-teacher-${process.pid}@example.test`,
      name: "E2E Mock Teacher",
      classSlug: draftFixture.slug,
      teacher: true,
    });

    try {
      // 1. Teacher views lesson page: must see instructor notice, NOT student uploader
      const teacherPage = await teacherCtx.newPage();
      await teacherPage.goto(`/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}`);
      const teacherCard = teacherPage.getByTestId("assignment-mock-agent");
      await expect(teacherCard).toBeVisible();
      await expect(teacherCard.getByTestId("teacher-assignment-notice")).toBeVisible();
      await expect(teacherCard.getByText("Review submissions in homework matrix →")).toBeVisible();
      await expect(teacherCard.getByTestId("notebook-dropzone")).toHaveCount(0);
      await teacherPage.close();

      // 2. Student views lesson page: sees student uploader dropzone
      const page = await studentCtx.newPage();
      await page.goto(`/classes/${draftFixture.slug}/lessons/${draftFixture.lessonSlug}`);
      const asgCard = page.getByTestId("assignment-mock-agent");
      await expect(asgCard).toBeVisible();
      const dropzone = asgCard.getByTestId("notebook-dropzone");
      await expect(dropzone).toBeVisible();

      // (a) Client validation: reject non-.ipynb file
      const fileInput = asgCard.getByTestId("notebook-file-input");
      await fileInput.setInputFiles({
        name: "test.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("not a notebook"),
      });
      await expect(asgCard.getByTestId("upload-error")).toHaveText(
        "Only Jupyter Notebook (.ipynb) files are accepted.",
      );

      // (b) Valid .ipynb file displays selected file name
      await fileInput.setInputFiles({
        name: "solution.ipynb",
        mimeType: "application/x-ipynb+json",
        buffer: Buffer.from('{"cells":[],"metadata":{}}'),
      });
      await expect(asgCard.getByTestId("selected-file-name")).toHaveText("solution.ipynb");
      const submitBtn = asgCard.getByTestId("submit-notebook-btn");
      await expect(submitBtn).toBeVisible();

      await page.close();
    } finally {
      await student.dispose();
      await studentCtx.close();
      await teacher.dispose();
      await teacherCtx.close();
      await draftFixture.dispose();
    }
  });
});

/* NotebookUploader against mocked network. The only real thing here is the
 * scratch class (published under a unique e2e- slug for the length of a test, so a
 * student can reach its lesson page) and a student enrolled in it. Every call the
 * uploader makes — the submissions GET/POST, the token route and the Blob API — is
 * answered by page.route, so no row and no blob is ever written. */
test.describe("NotebookUploader with mocked network", () => {
  const ASSIGNMENT = "mock-agent";

  // The lesson page renders the uploader only when the table is there; without it
  // it renders the unavailable notice (covered in the last describe).
  test.beforeEach(async () => {
    skipUnlessIsolated();
    test.skip(
      !(await checkNotebookSubmissionsTableExists()),
      "NotebookSubmission table is not pushed to this database (run prisma db push to enable)",
    );
  });

  async function mockedStudent(browser: import("@playwright/test").Browser, tag: string) {
    const fixture = await draftClass({
      slug: `e2e-up-${tag}-${process.pid}`,
      title: `E2E Uploader ${tag} ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [{ type: "assignment", id: ASSIGNMENT, title: "Mock Agent", maxScore: 100 }],
      },
    });
    const ctx = await browser.newContext();
    const student = await signInAs(ctx, {
      email: `e2e-up-${tag}-${process.pid}@example.test`,
      name: "E2E Uploader Student",
      classSlug: fixture.slug,
    });
    const submissionsUrl = `**/api/classes/${fixture.slug}/lessons/${fixture.lessonSlug}/submissions`;
    const row = (over: Record<string, unknown> = {}) => ({
      id: "sub-mock",
      userId: student.userId,
      classId: "mock-cls",
      lessonSlug: fixture.lessonSlug,
      assignmentId: ASSIGNMENT,
      fileName: "solution.ipynb",
      fileBytes: 26,
      submittedAt: new Date().toISOString(),
      status: "submitted",
      grade: null,
      maxGrade: 100,
      feedback: null,
      gradedBy: null,
      gradedAt: null,
      ...over,
    });
    return {
      fixture,
      ctx,
      student,
      submissionsUrl,
      row,
      async dispose() {
        await student.dispose();
        await ctx.close();
        await fixture.dispose();
      },
    };
  }

  const NOTEBOOK = {
    name: "solution.ipynb",
    mimeType: "application/x-ipynb+json",
    buffer: Buffer.from('{"cells":[],"metadata":{}}'),
  };

  test("token failure refreshes the current submission without locking out another upload", async ({
    browser,
  }) => {
    const m = await mockedStudent(browser, "t409");
    try {
      const page = await m.ctx.newPage();
      let tokenCalls = 0;
      let getCalls = 0;
      await page.route("**/api/blob/upload-submission-token", async (route) => {
        tokenCalls++;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "temporary token failure" }),
        });
      });
      await page.route(m.submissionsUrl, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        getCalls++;
        // Empty when the pre-upload check runs; the row only appears afterwards
        // (another tab won the race), so only the failure path can discover it.
        const submissions =
          getCalls === 1
            ? []
            : [
                m.row({
                  status: "graded",
                  grade: 92,
                  feedback: "Great job on the tools implementation!",
                  gradedBy: "Teacher",
                  gradedAt: new Date().toISOString(),
                }),
              ];
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ submissions }),
        });
      });

      await page.goto(`/classes/${m.fixture.slug}/lessons/${m.fixture.lessonSlug}`);
      const card = page.getByTestId(`assignment-${ASSIGNMENT}`);
      await card.getByTestId("notebook-file-input").setInputFiles(NOTEBOOK);
      await card.getByTestId("submit-notebook-btn").click();

      // Polled, not read once: click() resolves when the button is pressed, before
      // the uploader's pre-check GET and the token request have gone out.
      await expect
        .poll(() => tokenCalls, { message: "the token route must have been attempted" })
        .toBeGreaterThanOrEqual(1);
      await expect.poll(() => getCalls).toBeGreaterThanOrEqual(2);
      await expect(card.getByTestId("submission-feedback-card")).toBeVisible();
      await expect(card.getByTestId("grade-badge")).toHaveText("Graded · 92 / 100 pts");
      await expect(card.getByTestId("feedback-content")).toHaveText(
        "Great job on the tools implementation!",
      );
      await expect(card.getByTestId("upload-error")).toContainText("temporary token failure");
      await expect(card.getByTestId("selected-file-name")).toHaveText("solution.ipynb");
      await expect(card.getByTestId("submit-notebook-btn")).toBeVisible();
      await expect(card.getByTestId("notebook-dropzone")).toBeVisible();
    } finally {
      await m.dispose();
    }
  });

  test("a refused token shows the route's reason, not Vercel Blob's generic message", async ({
    browser,
  }) => {
    // `upload()` from @vercel/blob/client reported every refusal as "Failed to
    // retrieve the client token" and dropped the body — all a refused student saw.
    const m = await mockedStudent(browser, "t403");
    try {
      const page = await m.ctx.newPage();
      const tokenBodies: Array<{ type: string; payload: { pathname: string } }> = [];
      await page.route("**/api/blob/upload-submission-token", async (route) => {
        tokenBodies.push(route.request().postDataJSON());
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: "some reason only the server knows" }),
        });
      });
      await page.route(m.submissionsUrl, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ submissions: [] }),
        });
      });

      await page.goto(`/classes/${m.fixture.slug}/lessons/${m.fixture.lessonSlug}`);
      const card = page.getByTestId(`assignment-${ASSIGNMENT}`);
      await card
        .getByTestId("notebook-file-input")
        .setInputFiles({ ...NOTEBOOK, name: "Final version..ipynb" });
      await card.getByTestId("submit-notebook-btn").click();

      const error = card.getByTestId("upload-error");
      await expect(error).toHaveText("Upload refused: some reason only the server knows.");
      await expect(error).not.toContainText("Vercel Blob");
      // The same protocol `upload()` speaks, and a run of dots never reaches the path.
      expect(tokenBodies).toHaveLength(1);
      expect(tokenBodies[0].type).toBe("blob.generate-client-token");
      expect(tokenBodies[0].payload.pathname).toMatch(/\/Final_version\.ipynb$/);
    } finally {
      await m.dispose();
    }
  });

  test("a failed replacement save retries the staged blob and a successful version clears the old grade", async ({
    browser,
  }) => {
    const m = await mockedStudent(browser, "retry");
    try {
      const page = await m.ctx.newPage();
      let tokenCalls = 0;
      let blobPuts = 0;
      const commitBodies: Array<{ fileUrl: string; assignmentId: string }> = [];
      const previousSubmission = m.row({
        id: "sub-previous",
        fileName: "previous.ipynb",
        status: "graded",
        grade: 92,
        feedback: "Previous review",
        gradedBy: "Teacher",
        gradedAt: new Date().toISOString(),
      });
      const replacementSubmission = m.row({
        id: "sub-replacement",
        fileName: "replacement.ipynb",
      });
      let releaseBlob: () => void = () => {};
      const blobGate = new Promise<void>((resolve) => (releaseBlob = resolve));

      await page.route("**/api/blob/upload-submission-token", async (route) => {
        tokenCalls++;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            type: "blob.generate-client-token",
            clientToken: "vercel_blob_client_mockstore_abcdef",
          }),
        });
      });
      // The Blob API lives on another origin, so the browser preflights it.
      const cors = (route: import("@playwright/test").Route) => ({
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,PUT,POST,OPTIONS",
        "access-control-allow-headers":
          route.request().headers()["access-control-request-headers"] ?? "*",
        "access-control-expose-headers": "*",
      });
      await page.route(/vercel\.com\/api\/blob/, async (route) => {
        if (route.request().method() === "OPTIONS") {
          return route.fulfill({ status: 204, headers: cors(route) });
        }
        blobPuts++;
        const pathname = new URL(route.request().url()).searchParams.get("pathname") ?? "x";
        await blobGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: cors(route),
          body: JSON.stringify({
            url: `https://mockstore.private.blob.vercel-storage.com/${pathname}`,
            downloadUrl: `https://mockstore.private.blob.vercel-storage.com/${pathname}?download=1`,
            pathname,
            contentType: "application/x-ipynb+json",
            contentDisposition: "attachment",
          }),
        });
      });
      let posts = 0;
      await page.route(m.submissionsUrl, async (route) => {
        const req = route.request();
        if (req.method() === "GET") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ submissions: [previousSubmission] }),
          });
        }
        posts++;
        const body = req.postDataJSON();
        commitBodies.push(body);
        if (posts === 1) {
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "database hiccup" }),
          });
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ submission: replacementSubmission }),
        });
      });

      await page.goto(`/classes/${m.fixture.slug}/lessons/${m.fixture.lessonSlug}`);
      const card = page.getByTestId(`assignment-${ASSIGNMENT}`);
      await card.getByTestId("notebook-file-input").setInputFiles(NOTEBOOK);
      await card.getByTestId("submit-notebook-btn").click();

      // Upload is in flight (blob held back): the progress bar is up
      await expect(card.getByTestId("upload-progress")).toBeVisible();
      releaseBlob();

      // The commit fails once; the uploader stays open and offers a retry
      await expect(card.getByTestId("upload-error")).toContainText("database hiccup");
      expect(blobPuts).toBe(1);
      expect(posts).toBe(1);

      // Retry with the same file selected; it must retain the existing submission until success.
      await expect(card.getByTestId("grade-badge")).toHaveText("Graded · 92 / 100 pts");
      await card.getByTestId("submit-notebook-btn").click();
      await expect(card.getByTestId("status-badge")).toHaveText("Submitted · Awaiting Review");
      await expect(card.getByTestId("grade-badge")).toHaveCount(0);
      await expect(card.getByTestId("notebook-dropzone")).toBeVisible();

      expect(blobPuts, "retry must reuse the staged blob").toBe(1);
      expect(tokenCalls, "retry must not ask for a second token").toBe(1);
      expect(posts).toBe(2);
      expect(commitBodies[1].fileUrl).toBe(commitBodies[0].fileUrl);
      expect(commitBodies[0].fileUrl).toContain(
        `classes/${m.fixture.slug}/${m.fixture.lessonSlug}/submissions/${m.student.userId}/${ASSIGNMENT}/`,
      );
    } finally {
      await m.dispose();
    }
  });

  test("503 from the submissions route shows the unavailable notice instead of a dead dropzone", async ({
    browser,
  }) => {
    const m = await mockedStudent(browser, "u503");
    try {
      const page = await m.ctx.newPage();
      let tokenCalls = 0;
      await page.route("**/api/blob/upload-submission-token", async (route) => {
        tokenCalls++;
        await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
      });
      await page.route(m.submissionsUrl, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "not enabled", unavailable: true, submissions: [] }),
        });
      });

      await page.goto(`/classes/${m.fixture.slug}/lessons/${m.fixture.lessonSlug}`);
      const card = page.getByTestId(`assignment-${ASSIGNMENT}`);
      await card.getByTestId("notebook-file-input").setInputFiles(NOTEBOOK);
      await card.getByTestId("submit-notebook-btn").click();

      await expect(card.getByTestId("uploader-unavailable")).toBeVisible();
      await expect(card.getByTestId("notebook-dropzone")).toHaveCount(0);
      expect(tokenCalls, "nothing is uploaded when the table is missing").toBe(0);
    } finally {
      await m.dispose();
    }
  });

  test("Clear drops the staged file and error", async ({ browser }) => {
    const m = await mockedStudent(browser, "clear");
    try {
      const page = await m.ctx.newPage();
      await page.goto(`/classes/${m.fixture.slug}/lessons/${m.fixture.lessonSlug}`);
      const card = page.getByTestId(`assignment-${ASSIGNMENT}`);
      await card.getByTestId("notebook-file-input").setInputFiles(NOTEBOOK);
      await expect(card.getByTestId("selected-file-name")).toHaveText("solution.ipynb");
      await card.getByTestId("clear-notebook-btn").click();
      await expect(card.getByTestId("selected-file-name")).toHaveCount(0);
      await expect(card.getByTestId("submit-notebook-btn")).toHaveCount(0);
    } finally {
      await m.dispose();
    }
  });
});

test.describe("Homework overview without the NotebookSubmission table", () => {
  test("assignments are flagged unavailable, not counted as not handed in", async ({
    browser,
  }) => {
    skipUnlessIsolated();
    const tableExists = await checkNotebookSubmissionsTableExists();
    test.skip(
      tableExists,
      "NotebookSubmission table exists in this database, so the table-missing path cannot be reached",
    );

    const fixture = await draftClass({
      slug: `e2e-hw-unavail-${process.pid}`,
      title: `E2E HW Unavailable ${process.pid}`,
      lesson: "l01-scratch",
      publishForStudents: true,
      homework: {
        due: "2026-10-20T23:59:00Z",
        items: [{ type: "assignment", id: "hw-a", title: "Assignment A", maxScore: 100 }],
      },
    });
    const teacherCtx = await browser.newContext();
    const teacher = await signInAs(teacherCtx, {
      email: `e2e-hwu-teacher-${process.pid}@example.test`,
      name: "E2E HWU Teacher",
      classSlug: fixture.slug,
      teacher: true,
    });
    const studentCtx = await browser.newContext();
    const student = await signInAs(studentCtx, {
      email: `e2e-hwu-student-${process.pid}@example.test`,
      name: "E2E HWU Student",
      classSlug: fixture.slug,
    });
    try {
      const page = await teacherCtx.newPage();
      const overview = await page.goto(`/classes/${fixture.slug}/homework?tab=homework`);
      expect(overview?.status()).toBe(200);
      await expect(page.getByTestId("submissions-unavailable-notice")).toBeVisible();
      const cell = page.getByTestId(`hw-unavailable-${fixture.lessonSlug}`);
      await expect(cell).toBeVisible();
      await expect(cell).not.toHaveText("0/1");

      const focused = await page.goto(
        `/classes/${fixture.slug}/homework?lesson=${fixture.lessonSlug}`,
      );
      expect(focused?.status()).toBe(200);
      await expect(page.getByTestId("submissions-unavailable-notice")).toBeVisible();
      // The enrolled student gets the same answer: no dead dropzone, no fake "not submitted"
      const studentPage = await studentCtx.newPage();
      await studentPage.goto(`/classes/${fixture.slug}/lessons/${fixture.lessonSlug}`);
      const card = studentPage.getByTestId("assignment-hw-a");
      await expect(card.getByTestId("lesson-status-badge")).toHaveText("Submissions Unavailable");
      await expect(card.getByTestId("notebook-dropzone")).toHaveCount(0);
      await studentPage.close();
      await page.close();
    } finally {
      await student.dispose();
      await studentCtx.close();
      await teacher.dispose();
      await teacherCtx.close();
      await fixture.dispose();
    }
  });
});
