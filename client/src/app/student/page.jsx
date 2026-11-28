'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Award, BookOpen, CalendarClock, CircleCheck, GraduationCap, Lock, PlayCircle, TrendingUp, Video } from 'lucide-react';
import { get } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';
import { Button, Card, CardHeader, ProgressRing, StatCard } from '@/components/ui';
import { useJoinLiveClass } from '@/features/live-classes/useJoinLiveClass';
import { QueryState, EmptyState } from '@/components/feedback/States';
import { Loader } from '@/components/feedback/Loader';
import { useAuth } from '@/features/auth/AuthProvider';
import CourseTile from '@/features/learning/CourseTile';
import { lessonCount } from '@/features/learning/ProgressSummary';
import LockedCourseTile from '@/features/learning/LockedCourseTile';
import { learningKeys } from '@/features/learning/keys';
import { formatDateTime } from '@/lib/utils';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export default function StudentDashboardPage() {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ['student', 'dashboard'], queryFn: () => get(EP.student.dashboard).then((r) => r.data) });
  // Courses of the other store plans: shown locked, each with its own "Unlock" button.
  const locked = useQuery({ queryKey: learningKeys.locked, queryFn: () => get(EP.student.lockedCourses).then((r) => r.data) });
  const lockedCourses = locked.data?.is_plan_buyer ? locked.data.courses : [];

  return (
    <QueryState query={query} loading={<Loader />}>
      {(d) => {
        // Continue where the learner left off: the first course that is not finished yet.
        const resume = d.recent_courses.find((c) => Number(c.completion_percentage) < 100) || d.recent_courses[0];
        return (
          <div className="space-y-6 sm:space-y-8">
            {/* Welcome + resume */}
            <section className="bg-hero relative overflow-hidden rounded-2xl p-5 text-white shadow-xl shadow-brand-900/15 sm:rounded-3xl sm:p-8">
              <span className="swoosh -right-20 -top-24 h-44 w-64 rotate-[-28deg] opacity-90" aria-hidden />
              <span className="swoosh -bottom-28 -left-24 h-40 w-72 rotate-[30deg] opacity-80" aria-hidden />
              <div className="bg-diya-glow pointer-events-none absolute -bottom-24 left-1/3 size-72 opacity-50" aria-hidden />
              <div className="relative grid items-center gap-6 lg:grid-cols-[1.3fr_1fr]">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.14em] text-accent-300">{greeting()}</p>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-4xl">{user?.first_name ? `${user.first_name}, welcome back` : 'Welcome back'}</h1>
                  <p className="mt-2 max-w-md text-brand-100">
                    {resume ? 'Pick up right where you left off.' : 'Your courses will show up here as soon as your purchase is confirmed.'}
                  </p>
                </div>
                {resume && (
                  <div className="rounded-2xl bg-white p-5 text-slate-900 shadow-2xl shadow-brand-950/30 ring-1 ring-white/40">
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Continue learning</p>
                    <div className="mt-3 flex items-center gap-4">
                      <ProgressRing value={resume.completion_percentage} size={64} stroke={6} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 font-semibold leading-snug">{resume.course.title}</p>
                        {/* <ProgressBar value={resume.completion_percentage} className="mt-2" /> */}
                      </div>
                    </div>
                    <Link
                      href={`/student/learn/${resume.course.id}`}
                      className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-linear-to-b from-accent-600 to-accent-700 text-sm font-semibold text-white shadow-md shadow-accent-800/30 transition hover:from-accent-700 hover:to-accent-800 active:translate-y-px"
                    >
                      <PlayCircle className="size-4" aria-hidden /> {Number(resume.completion_percentage) > 0 ? 'Continue' : 'Start course'}
                    </Link>
                  </div>
                )}
              </div>
            </section>

            {/*
              Below xl everything stacks, with live classes straight after the welcome banner.
              On xl the live classes card moves to a right-hand column beside "My courses".
            */}
            <div className="grid gap-6 sm:gap-8 xl:grid-cols-[minmax(0,1fr)_340px]">
              {/* Live classes */}
              <aside className="min-w-0 xl:col-start-2 xl:row-start-2 xl:self-start">
                <UpcomingLiveClasses />
              </aside>

              {/* Numbers */}
              <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:col-span-2 xl:row-start-1 xl:grid-cols-4">
                <StatCard label="Enrolled courses" value={d.overview.enrolled_courses} icon={BookOpen} href="/student/courses" />
                <StatCard label="Average progress" value={`${d.overview.average_progress}%`} icon={TrendingUp} />
                <StatCard label="Completed" value={d.overview.completed_courses} icon={CircleCheck} />
                <StatCard label="Certificates" value={d.overview.certificates_issued} icon={Award} href="/student/certificates" />
              </div>

              {/* Courses */}
              <section className="min-w-0 xl:col-start-1 xl:row-start-2">
                <div className="mb-4 flex items-end justify-between">
                  <h2 className="text-lg font-semibold text-slate-900">My courses</h2>
                  <Link href="/student/courses" className="text-sm font-medium text-brand-700 hover:underline">
                    View all
                  </Link>
                </div>
                {d.recent_courses.length === 0 ? (
                  <Card>
                    <EmptyState
                      icon={GraduationCap}
                      title="No courses yet"
                      description="Courses you purchase appear here automatically. If you just paid, it can take a minute - or write to support@antarikshtv.com."
                    />
                  </Card>
                ) : (
                  <div className="grid gap-6 sm:grid-cols-2">
                    {d.recent_courses.slice(0, 4).map((c) => (
                      <CourseTile
                        key={c.enrollment_id}
                        id={c.course.id}
                        title={c.course.title}
                        thumbnail={c.course.thumbnail_url}
                        pct={c.completion_percentage}
                        status={c.progress?.status}
                        statusLabel={c.progress?.status_label}
                        lessons={lessonCount(c.progress)}
                      />
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* More courses to buy */}
            {lockedCourses.length > 0 && (
              <section aria-labelledby="more-courses">
                <div className="mb-4 flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                    <Lock className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 id="more-courses" className="text-lg font-semibold text-slate-900">More courses you can unlock</h2>
                    <p className="text-sm text-slate-500">These are part of other plans. Buy a course on its own, or upgrade your plan, to open it.</p>
                  </div>
                  {locked.data?.plans_url && (
                    <a href={locked.data.plans_url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-sm font-medium text-brand-700 hover:underline">
                      See plans
                    </a>
                  )}
                </div>
                <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
                  {lockedCourses.map((c) => (
                    <LockedCourseTile key={c.id} course={c} />
                  ))}
                </div>
              </section>
            )}
          </div>
        );
      }}
    </QueryState>
  );
}

/**
 * Next live classes with a Join button. Uses the live classes list (it carries can_join / join_opens_at)
 * and refreshes every minute so the button appears by itself when the join window opens.
 */
function UpcomingLiveClasses() {
  const { join, joiningId } = useJoinLiveClass();
  const query = useQuery({
    queryKey: ['student', 'live-classes', 'dashboard'],
    queryFn: () => get(EP.student.liveClasses, { scope: 'upcoming', limit: 5 }).then((r) => r.data.live_classes),
    refetchInterval: 60 * 1000
  });
  const classes = query.data || [];

  return (
    <Card>
      <CardHeader
        title="Upcoming live classes"
        action={
          <Link href="/student/live-classes" className="text-sm font-medium text-brand-700 hover:underline">
            View all
          </Link>
        }
      />
      {query.isLoading ? (
        <p className="px-5 py-6 text-sm text-slate-500">Loading classes...</p>
      ) : query.isError ? (
        <p className="px-5 py-6 text-sm text-red-600">Could not load live classes.</p>
      ) : classes.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No upcoming classes" description="Scheduled classes will be listed here." />
      ) : (
        <ul className="divide-y divide-slate-100">
          {classes.map((c) => {
            const isLive = c.status === 'live';
            return (
              <li key={c.id} className="px-5 py-4">
                <div className="flex gap-3">
                  <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${isLive ? 'bg-red-50 text-red-600' : 'bg-brand-50 text-brand-700'}`}>
                    {isLive ? <Video className="size-5" aria-hidden /> : <CalendarClock className="size-5" aria-hidden />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-slate-900">{c.title}</p>
                      {isLive && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                          <span className="size-1.5 animate-pulse rounded-full bg-white" aria-hidden /> Live
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate-500">{c.course?.title}</p>
                    <p className="mt-0.5 text-xs font-medium text-brand-700">{formatDateTime(c.scheduled_start)}</p>
                  </div>
                </div>
                {c.can_join ? (
                  <Button
                    className="mt-3 w-full"
                    variant={isLive ? 'accent' : 'primary'}
                    onClick={() => join(c)}
                    loading={joiningId === c.id}
                    aria-label={`Join ${c.title}`}
                  >
                    {joiningId !== c.id && <Video className="size-4" aria-hidden />} {isLive ? 'Join now' : 'Join class'}
                  </Button>
                ) : (
                  <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-center text-xs text-slate-500">
                    Join opens {formatDateTime(c.join_opens_at)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
