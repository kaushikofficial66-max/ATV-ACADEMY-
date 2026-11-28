'use client';

import { Card, ProgressBar, ProgressRing, StatusBadge } from '@/components/ui';

/** Friendly one-liner under the progress ring, from the 90% completion rule. */
export const progressHint = (p) => {
  switch (p.status) {
    case 'completed':
      return 'Course completed. Your certificate is available.';
    case 'pending_approval':
      return 'Your final project is waiting for approval. You will reach 100% once it is approved.';
    case 'resubmission_required':
      return 'Changes were requested on your final project. Update it and submit again.';
    case 'project_unlocked':
      return 'You unlocked the final project. Submit it to complete the course.';
    default:
      return p.requires_project
        ? `A lesson counts as done when you watch 90% of its recording or attend its live class. Finish every lesson to unlock the final project (${p.progress_cap_percentage}%), which completes the course.`
        : 'A lesson counts as done when you watch 90% of its recording or attend its live class. Finish every lesson to complete the course.';
  }
};

/** "7 of 12 lessons" (new or older API field names). */
export const lessonCount = (p) => {
  const done = p?.completed_lessons ?? p?.completed_lectures;
  const total = p?.total_lessons ?? p?.total_lectures;
  return total > 0 ? `${done || 0} of ${total} lessons` : null;
};

/**
 * Course progress card (ring + status + "7 of 12 lessons"). Completed lessons take the course up to the cap,
 * the approved final project takes it to 100%.
 */
export default function ProgressSummary({ progress }) {
  if (!progress) return null;
  const pct = Number(progress.completion_percentage || 0);
  const cap = progress.progress_cap_percentage;
  return (
    <Card className="p-5">
      <div className="flex items-center gap-4">
        <ProgressRing value={pct} size={72} stroke={7} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Your progress</p>
          {lessonCount(progress) && <p className="text-sm text-slate-600">{lessonCount(progress)} completed</p>}
          <div className="mt-1">
            <StatusBadge status={progress.status} label={progress.status_label} />
          </div>
        </div>
      </div>
      <div className="relative mt-4">
        <ProgressBar value={pct} />
        {progress.requires_project && cap < 100 && (
          <span className="absolute -top-1 h-4 w-0.5 bg-slate-400" style={{ left: `${cap}%` }} title={`${cap}% - final project unlocks`} aria-hidden />
        )}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-500">{progressHint(progress)}</p>
    </Card>
  );
}
