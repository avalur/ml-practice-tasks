"use client";

import React, { useState, useRef } from "react";
import { put, type HandleUploadBody } from "@vercel/blob/client";
import {
  formatBytes,
  formatExts,
  isNotebookOnly,
  sanitizeFileName,
  SUBMISSION_FORMATS,
  type SubmissionFormat,
  submissionPrefix,
  validateNotebookFile,
  type NotebookSubmissionData,
} from "@/lib/classes-shared";
import { reportClientError } from "@/lib/client-errors";
import { SubmissionFeedbackCard } from "./SubmissionFeedbackCard";

export interface NotebookUploaderProps {
  classSlug: string;
  lessonSlug: string;
  assignmentId: string;
  userId: string;
  initialSubmission?: NotebookSubmissionData | null;
  maxScore?: number;
  renderedFeedbackHtml?: string | null;
  submissionsUnavailable?: boolean;
  onSubmitted?: (submission: NotebookSubmissionData) => void;
  /** What the assignment takes (`acceptedFormats`); a notebook when omitted. */
  formats?: SubmissionFormat[];
}

const NOTEBOOK: SubmissionFormat[] = ["ipynb"];

const TOKEN_URL = "/api/blob/upload-submission-token";

/** Asks our route for a client upload token, exactly as `upload()` from
 * `@vercel/blob/client` does — but keeps the route's answer. `upload()` turns
 * every refusal into "Vercel Blob: Failed to  retrieve the client token" and
 * drops the body, which is all a refused student got to see. */
async function requestUploadToken(pathname: string, clientPayload: string): Promise<string> {
  const event: HandleUploadBody = {
    type: "blob.generate-client-token",
    payload: { pathname, clientPayload, multipart: false },
  };
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  const data = (await res.json().catch(() => null)) as {
    clientToken?: unknown;
    error?: unknown;
  } | null;
  if (res.ok && typeof data?.clientToken === "string") {
    return data.clientToken;
  }
  const reason = typeof data?.error === "string" && data.error ? data.error : null;
  if (res.status === 401) {
    throw new Error("You are signed out. Sign in again and retry the upload.");
  }
  if (!res.ok && res.status < 500 && reason) {
    throw new Error(`Upload refused: ${reason}.`);
  }
  throw new Error(
    `The upload could not start${reason ? ` (${reason})` : ""}: HTTP ${res.status}. Please try again.`,
  );
}

/** Identity of a picked file. Re-picking the same file creates a new `File` object,
 * so object identity would force a second upload (and an orphaned blob) on retry. */
function fileKey(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

export function NotebookUploader({
  classSlug,
  lessonSlug,
  assignmentId,
  userId,
  initialSubmission,
  maxScore,
  renderedFeedbackHtml,
  submissionsUnavailable = false,
  onSubmitted,
  formats = NOTEBOOK,
}: NotebookUploaderProps) {
  const exts = formatExts(formats);
  const noun = formats.length === 1 ? SUBMISSION_FORMATS[formats[0]].noun : "File";
  const [submission, setSubmission] = useState<NotebookSubmissionData | null>(
    initialSubmission ?? null,
  );
  const [isUnavailable, setIsUnavailable] = useState(submissionsUnavailable);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [stagedBlob, setStagedBlob] = useState<{
    url: string;
    fileName: string;
    fileBytes: number;
    key: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function validateFile(file: File): string | null {
    const res = validateNotebookFile(file.name, file.size, undefined, formats);
    return res.valid ? null : (res.error ?? "Invalid file");
  }

  function handleFileSelected(file: File) {
    setError(null);
    const validationError = validateFile(file);
    if (validationError) {
      setSelectedFile(null);
      setStagedBlob(null);
      setError(validationError);
      return;
    }
    setSelectedFile(file);
    // A different file invalidates the staged upload; the same file keeps it, so a
    // retry after a failed save commits the blob already uploaded.
    setStagedBlob((prev) => (prev && prev.key === fileKey(file) ? prev : null));
  }

  function onFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      handleFileSelected(file);
    }
  }

  function onDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!uploading && !isUnavailable) {
      setIsDragOver(true);
    }
  }

  function onDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragOver(false);
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragOver(false);
    if (uploading || isUnavailable) return;

    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileSelected(file);
    }
  }

  async function fetchExistingSubmission(): Promise<{
    submission: NotebookSubmissionData | null;
    unavailable?: boolean;
    forbidden?: boolean;
    status?: number;
  }> {
    try {
      const res = await fetch(`/api/classes/${classSlug}/lessons/${lessonSlug}/submissions`);
      if (res.status === 503) {
        return { submission: null, unavailable: true, status: 503 };
      }
      if (res.status === 403) {
        return { submission: null, forbidden: true, status: 403 };
      }
      if (res.ok) {
        const data = await res.json();
        if (data.unavailable) {
          return { submission: null, unavailable: true, status: 503 };
        }
        const found = data.submissions?.find(
          (s: NotebookSubmissionData) => s.assignmentId === assignmentId,
        );
        if (found) {
          return {
            submission: {
              ...found,
              submittedAt:
                typeof found.submittedAt === "string"
                  ? found.submittedAt
                  : new Date(found.submittedAt).toISOString(),
              gradedAt: found.gradedAt
                ? typeof found.gradedAt === "string"
                  ? found.gradedAt
                  : new Date(found.gradedAt).toISOString()
                : null,
            },
            status: 200,
          };
        }
        return { submission: null, status: 200 };
      }
    } catch {}
    return { submission: null };
  }

  async function handleSubmit() {
    if (!selectedFile || uploading || isUnavailable) return;

    setUploading(true);
    setProgress(0);
    setError(null);

    try {
      // Check availability and refresh the currently recorded version before uploading.
      const preCheck = await fetchExistingSubmission().catch(() => null);
      if (preCheck?.submission) {
        setSubmission(preCheck.submission);
      }
      if (preCheck?.unavailable) {
        setIsUnavailable(true);
        setError("Notebook submissions are currently unavailable on this deployment.");
        setUploading(false);
        return;
      }
      if (preCheck?.forbidden) {
        setError("Instructors cannot submit homework.");
        setUploading(false);
        return;
      }

      let blobUrl =
        stagedBlob && stagedBlob.key === fileKey(selectedFile) ? stagedBlob.url : null;
      let blobFileName = selectedFile.name;
      let blobFileBytes = selectedFile.size;

      // 1. Direct client-to-blob upload if not already staged
      if (!blobUrl) {
        const cleanFileName = sanitizeFileName(selectedFile.name, undefined, formats);
        const prefix = submissionPrefix(classSlug, lessonSlug, userId, assignmentId);
        const targetPath = `${prefix}${cleanFileName}`;

        const clientToken = await requestUploadToken(
          targetPath,
          JSON.stringify({ classSlug, lessonSlug, assignmentId }),
        );
        const blobResult = await put(targetPath, selectedFile, {
          access: "private",
          token: clientToken,
          onUploadProgress: (p) => {
            setProgress(p.percentage);
          },
        });

        blobUrl = blobResult.url;
        setStagedBlob({
          url: blobUrl,
          fileName: selectedFile.name,
          fileBytes: selectedFile.size,
          key: fileKey(selectedFile),
        });
      }

      // 2. Commit submission to PostgreSQL database
      const res = await fetch(
        `/api/classes/${classSlug}/lessons/${lessonSlug}/submissions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assignmentId,
            fileUrl: blobUrl,
            fileName: blobFileName,
            fileBytes: blobFileBytes,
          }),
        },
      );

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(
          errorData.error || `Failed to record submission (HTTP ${res.status})`,
        );
      }

      const data = await res.json();
      const newSubmission: NotebookSubmissionData = {
        ...data.submission,
        submittedAt:
          typeof data.submission.submittedAt === "string"
            ? data.submission.submittedAt
            : new Date(data.submission.submittedAt).toISOString(),
        gradedAt: data.submission.gradedAt
          ? typeof data.submission.gradedAt === "string"
            ? data.submission.gradedAt
            : new Date(data.submission.gradedAt).toISOString()
          : null,
      };

      setSubmission(newSubmission);
      setSelectedFile(null);
      setStagedBlob(null);
      if (onSubmitted) {
        onSubmitted(newSubmission);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      reportClientError({
        kind: "report",
        message: msg,
        context: { component: "NotebookUploader", classSlug, lessonSlug, assignmentId },
      });
      // Refresh status after failures: a token or save error must not discard the
      // selected file or mark it as successfully submitted.
      const check = await fetchExistingSubmission().catch(() => null);
      if (check?.submission) {
        setSubmission(check.submission);
        if (onSubmitted) onSubmitted(check.submission);
      }
      if (check?.unavailable) {
        setIsUnavailable(true);
        setError("Notebook submissions are currently unavailable on this deployment (database table missing).");
        return;
      }
      if (check?.forbidden) {
        setError("You do not have permission to submit homework for this class.");
        return;
      }
      setError(msg);
    } finally {
      setUploading(false);
    }
  }

  if (isUnavailable) {
    return (
      <div className="notebook-notice muted" data-testid="uploader-unavailable">
        ⚠️ Notebook submissions are currently unavailable on this deployment.
      </div>
    );
  }

  return (
    <div className="notebook-uploader-container" data-testid="notebook-uploader">
      {submission && (
        <SubmissionFeedbackCard
          submission={submission}
          maxScore={maxScore}
          classSlug={classSlug}
          lessonSlug={lessonSlug}
          renderedFeedbackHtml={renderedFeedbackHtml}
        />
      )}
      <div
        className={`notebook-dropzone ${isDragOver ? "dragover" : ""} ${
          selectedFile ? "has-file" : ""
        }`}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onClick={() => !uploading && fileInputRef.current?.click()}
        data-testid="notebook-dropzone"
      >
        <input
          type="file"
          ref={fileInputRef}
          onChange={onFileInputChange}
          accept={formats.map((f) => SUBMISSION_FORMATS[f].accept).join(",")}
          hidden
          data-testid="notebook-file-input"
        />

        {selectedFile ? (
          <div className="notebook-dropzone-selected">
            <span className="notebook-file-icon">
              {formats.length === 1 ? SUBMISSION_FORMATS[formats[0]].icon : "📄"}
            </span>
            <div className="notebook-file-info">
              <span className="notebook-file-title" data-testid="selected-file-name">
                {selectedFile.name}
              </span>
              <span className="muted text-xs">
                {formatBytes(selectedFile.size)} · Click or drop another file to change
              </span>
            </div>
          </div>
        ) : (
          <div className="notebook-dropzone-empty">
            <span className="notebook-file-icon">📤</span>
            <p className="notebook-dropzone-label">
              Drag and drop your completed <code>{exts}</code>{" "}
              {isNotebookOnly(formats) ? "notebook" : "file"} here, or{" "}
              <span className="notebook-browse-btn">browse</span>
            </p>
            <span className="muted text-xs">
              {formats.map((f) => SUBMISSION_FORMATS[f].label).join(" or ")} only · Up to 25 MB
            </span>
          </div>
        )}
      </div>

      {uploading && (
        <div className="notebook-upload-progress" data-testid="upload-progress">
          <div className="notebook-progress-bar">
            <div
              className="notebook-progress-fill"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="notebook-progress-meta">
            <span className="muted">Uploading solution to private store…</span>
            <span className="notebook-progress-pct">{Math.round(progress)}%</span>
          </div>
        </div>
      )}

      {error && (
        <div className="sub-modal-error mt-3" data-testid="upload-error">
          {error}
        </div>
      )}

      {selectedFile && !uploading && (
        <div className="notebook-uploader-actions mt-3">
          <button
            type="button"
            className="bt-login-btn notebook-submit-btn"
            onClick={handleSubmit}
            disabled={uploading}
            data-testid="submit-notebook-btn"
          >
            {submission ? `Upload New Version (${exts})` : `Submit ${noun} (${exts})`}
          </button>
          <button
            type="button"
            className="btn subtle small"
            onClick={() => {
              setSelectedFile(null);
              setStagedBlob(null);
              setError(null);
            }}
            data-testid="clear-notebook-btn"
            disabled={uploading}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
