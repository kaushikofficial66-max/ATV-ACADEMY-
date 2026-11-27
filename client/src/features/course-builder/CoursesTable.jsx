'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { get, patch, del } from '@/lib/api/client';
import { EP, manage } from '@/lib/api/endpoints';
import { Badge, Button, Card, CardHeader, PageHeader, StatusBadge } from '@/components/ui';
import ResourceList from '@/components/data/ResourceList';
import { useApiMutation } from '@/hooks/useApiMutation';
import { builderKeys } from './keys';
import { assetUrl, formatDate, formatPrice, fullName } from '@/lib/utils';
import { useConfirm } from '@/components/feedback/ConfirmProvider';

const STATUSES = ['draft', 'pending', 'approved', 'published', 'rejected', 'archived'];

/** Course list for tutors (their courses) and admins (all courses, with approval). */
export default function CoursesTable({ role }) {
  const router = useRouter();
  const isAdmin = role === 'admin';
  const ask = useConfirm();
  const approve = useApiMutation(({ id, action }) => patch(EP.admin.courseApproval(id), { action }), { invalidate: [builderKeys.courses(role)] });

  const plans = useQuery({ queryKey: ['admin', 'store-plan-options'], queryFn: () => get(EP.admin.storePlans).then((r) => r.data.plans), enabled: isAdmin });
  const plansOf = (courseId) => (plans.data || []).filter((p) => p.courses.some((c) => Number(c.course_id) === Number(courseId)));

  const remove = useApiMutation((id) => del(manage(role).course(id)), { invalidate: [builderKeys.courses(role)] });
  const onDelete = async (c) => {
    const ok = await ask({
      title: `Delete "${c.title}"?`,
      message: 'The course, its modules, lectures, videos and files are permanently deleted. This cannot be undone. (Courses with students or orders cannot be deleted - archive them instead.)',
      confirmLabel: 'Delete course'
    });
    if (ok) remove.mutate(c.id);
  };

  return (
    <>
      <PageHeader
        title="Courses"
        description={isAdmin ? 'All courses on the platform' : 'Courses you teach'}
        actions={
          <Button href={`/${role}/courses/new`}>
            <Plus className="size-4" aria-hidden /> New course
          </Button>
        }
      />
      <ResourceList
        queryKey={builderKeys.courses(role)}
        endpoint={isAdmin ? EP.admin.courses : manage(role).courses}
        dataKey="courses"
        searchPlaceholder="Search courses..."
        filters={[{ name: 'status', label: 'Status', options: STATUSES }]}
        empty="No courses yet."
        columns={[
          {
            key: 'title',
            header: 'Course',
            render: (c) => (
              <div className="flex items-center gap-3">
                <Link href={`/${role}/courses/${c.id}`} tabIndex={-1} aria-hidden className="relative block h-12 w-20 shrink-0 overflow-hidden rounded-md bg-hero">
                  {c.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={assetUrl(c.thumbnail_url)} alt="" className="size-full object-cover" loading="lazy" />
                  ) : (
                    <span className="flex size-full items-center justify-center text-lg font-bold text-white/60">{(c.title || '?').slice(0, 1).toUpperCase()}</span>
                  )}
                </Link>
                <div className="min-w-0">
                  <Link href={`/${role}/courses/${c.id}`} className="font-medium text-slate-900 hover:text-brand-800">
                    {c.title}
                  </Link>
                  <p className="text-xs text-slate-500">
                    {c.category?.name}
                    {isAdmin && c.tutors?.length ? ` · ${c.tutors.map(fullName).join(', ')}` : ''}
                  </p>
                  {isAdmin && plansOf(c.id).length > 0 && (
                    <p className="mt-1 flex flex-wrap gap-1">
                      {plansOf(c.id).map((p) => (
                        <Badge key={p.id} tone="blue">
                          {p.name}
                        </Badge>
                      ))}
                    </p>
                  )}
                </div>
              </div>
            )
          },
          { key: 'price', header: 'Price', render: (c) => formatPrice(c.effective_price ?? c.price) },
          { key: 'student_count', header: 'Students' },
          { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
          { key: 'updated_at', header: 'Updated', render: (c) => formatDate(c.updated_at) },
          {
            key: 'actions',
            header: '',
            render: (c) => (
              <div className="flex justify-end gap-2">
                {isAdmin && c.status === 'pending' && (
                  <>
                    <Button size="sm" onClick={() => approve.mutate({ id: c.id, action: 'publish' })}>
                      Approve & publish
                    </Button>
                    <Button size="sm" variant="ghost" onClick={async () => (await ask({ title: 'Reject this course?', message: 'The course will not be published.', confirmLabel: 'Reject' })) && approve.mutate({ id: c.id, action: 'reject' })}>
                      Reject
                    </Button>
                  </>
                )}
                <Button size="sm" variant="secondary" onClick={() => router.push(`/${role}/courses/${c.id}/curriculum`)}>
                  Curriculum
                </Button>
                {(isAdmin || ['draft', 'rejected'].includes(c.status)) && (
                  <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => onDelete(c)} loading={remove.isPending && remove.variables === c.id}>
                    Delete
                  </Button>
                )}
              </div>
            )
          }
        ]}
      />
      {isAdmin && plans.data?.length > 0 && <StorePlansCard plans={plans.data} />}
    </>
  );
}

/** Store plans (course bundles sold on the website) with the courses each one includes. */
function StorePlansCard({ plans }) {
  return (
    <Card className="mt-6 overflow-hidden">
      <CardHeader
        title="Store plans"
        description="Course bundles sold on the website. A buyer is enrolled in every course of the plan."
        action={
          <Button href="/admin/store-plans" size="sm" variant="secondary">
            Manage plans
          </Button>
        }
      />
      <ul className="divide-y divide-slate-100">
        {plans.map((p) => (
          <li key={p.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-slate-900">{p.name}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {p.courses.map((c) => (
                  <Link key={c.course_id} href={`/admin/courses/${c.course_id}`} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-700 hover:bg-brand-50 hover:text-brand-800">
                    {c.title}
                  </Link>
                ))}
              </div>
            </div>
            <span className="text-sm text-slate-500">{p.courses.length} course{p.courses.length === 1 ? '' : 's'}</span>
            <span className="w-28 text-sm font-medium text-slate-900 sm:text-right">{formatPrice(p.price)}</span>
            <StatusBadge status={p.status} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
