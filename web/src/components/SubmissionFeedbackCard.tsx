import React from "react";
import {
  effectiveMaxScore,
  fileFormat,
  formatBytes,
  formatDate,
  getDownloadEndpoint,
  getViewEndpoint,
  hasSubmissionFile,
  SUBMISSION_FORMATS,
  type NotebookSubmissionData,
} from "@/lib/classes-shared";

export interface SubmissionFeedbackCardProps {
  submission: NotebookSubmissionData;
  maxScore?: number;
  classSlug?: string;
  lessonSlug?: string;
  renderedFeedbackHtml?: string | null;
  showDownloadLink?: boolean;
}

export function SubmissionFeedbackCard({
  submission,
  maxScore,
  classSlug,
  lessonSlug,
  renderedFeedbackHtml,
  showDownloadLink = true,
}: SubmissionFeedbackCardProps) {
  const isGraded = submission.status === "graded" && submission.grade !== null;
  const resolvedMax = effectiveMaxScore(maxScore, submission.maxGrade);
  const html = renderedFeedbackHtml ?? null;
  const hasFile = hasSubmissionFile(submission);

  const downloadUrl =
    classSlug && lessonSlug ? getDownloadEndpoint(classSlug, lessonSlug, submission.id) : null;
  const viewUrl =
    classSlug && lessonSlug ? getViewEndpoint(classSlug, lessonSlug, submission.id) : null;

  return (
    <div className="notebook-feedback-box" data-testid="submission-feedback-card">
      <div className="notebook-feedback-header">
        <div className="notebook-feedback-status">
          {isGraded ? (
            <span className="badge tone-success" data-testid="grade-badge">
              Graded · {submission.grade} / {resolvedMax} pts
            </span>
          ) : (
            <span className="badge tone-warning" data-testid="status-badge">
              Submitted · Awaiting Review
            </span>
          )}
        </div>
        <div className="notebook-feedback-meta muted">
          {isGraded ? (
            <span>
              Graded by {submission.gradedBy ?? "Instructor"} on {formatDate(submission.gradedAt)}
            </span>
          ) : (
            <span>Submitted on {formatDate(submission.submittedAt)}</span>
          )}
        </div>
      </div>

      {showDownloadLink && hasFile && (
        <div className="notebook-file-box">
          <div className="notebook-file-details">
            <span className="notebook-file-name" title={submission.fileName}>
              {submission.fileName}
            </span>
            <span className="notebook-file-meta muted">
              {formatBytes(submission.fileBytes)} · Submitted on {formatDate(submission.submittedAt)}
            </span>
          </div>
          {downloadUrl && viewUrl && (
            <div className="notebook-file-actions">
              <a
                href={viewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn subtle small"
                data-testid="view-submission-link"
              >
                View ↗
              </a>
              <a
                href={downloadUrl}
                download={submission.fileName}
                className="btn subtle small notebook-download-btn"
                data-testid="download-submission-link"
              >
                Download {SUBMISSION_FORMATS[fileFormat(submission.fileName)].ext}
              </a>
            </div>
          )}
        </div>
      )}

      {isGraded && (
        <div className="notebook-feedback-body">
          <h4 className="notebook-feedback-title">Instructor Feedback</h4>
          {html ? (
            <div
              className="feedback-markdown-content"
              data-testid="feedback-content"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : submission.feedback ? (
            <div className="feedback-markdown-content pre-wrap" data-testid="feedback-content">
              {submission.feedback}
            </div>
          ) : (
            <p className="muted feedback-empty">
              No written feedback provided.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
