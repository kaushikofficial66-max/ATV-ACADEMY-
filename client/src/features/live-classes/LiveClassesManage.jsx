'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import { Plus } from 'lucide-react';
import { get, post, put, patch, del, getErrorMessage } from '@/lib/api/client';
import { EP, manage } from '@/lib/api/endpoints';
import { Badge, Button, Field, Input, PageHeader, Select, StatusBadge, Textarea } from '@/components/ui';
import Modal from '@/components/ui/Modal';
import ResourceList from '@/components/data/ResourceList';
import TutorPicker from '@/components/data/TutorPicker';
import { useAuth } from '@/features/auth/AuthProvider';
import { useApiMutation } from '@/hooks/useApiMutation';
import { builderKeys } from '@/features/course-builder/keys';
import { formatDateTime, fullName } from '@/lib/utils';
import { useConfirm } from '@/components/feedback/ConfirmProvider';

/** Schedule live classes on Zoom / webinar.gg / an own link, start them as host, change status. */
export const PLATFORM_LABELS = { zoom: 'Zoom', webinar_gg: 'webinar.gg', manual: 'Own link' };

/** Where the automatic recording -> Vimeo copy of a class stands. */
const RECORDING = {
  pending: { tone: 'amber', label: 'Waiting for class to end' },
  uploading: { tone: 'blue', label: 'Uploading to Vimeo' },
  uploaded: { tone: 'green', label: 'On Vimeo' },
  failed: { tone: 'red', label: 'Failed' }
};

function RecordingBadge({ liveClass: c }) {
  const info = RECORDING[c.recording_status];
  if (!info) return <span className="text-slate-400">-</span>;
  const waitingFor = c.meeting_provider === 'webinar_gg' ? 'Waiting for webinar.gg' : c.meeting_provider === 'zoom' ? 'Processing at Zoom' : 'Waiting for the link';
  const label = c.recording_status === 'pending' && c.status === 'completed' ? (c.external_recording_url ? 'Queued for Vimeo' : waitingFor) : info.label;
  return (
    <span title={c.recording_error || undefined}>
      <Badge tone={info.tone}>{label}</Badge>
    </span>
  );
}

export default function LiveClassesManage({ role }) {
  const m = manage(role);
  const key = builderKeys.liveClasses(role);
  const ask = useConfirm();
  const [creating, setCreating] = useState(false);
  const [recordingFor, setRecordingFor] = useState(null);
  const setStatus = useApiMutation(({ id, status }) => patch(m.liveClassStatus(id), { status }), { invalidate: [key] });
  const remove = useApiMutation((id) => del(m.liveClass(id)), { invalidate: [key] });

  const start = async (lc) => {
    const tab = window.open('', '_blank');
    try {
      const res = await get(m.liveClassStart(lc.id));
      if (tab) tab.location.href = res.data.start_url;
      if (res.data.provider === 'webinar_gg') toast.info('webinar.gg opened: sign in to your webinar.gg account there to host.');
    } catch (err) {
      tab?.close();
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title="Live classes"
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> Schedule class
          </Button>
        }
      />
      <ResourceList
        queryKey={key}
        endpoint={m.liveClasses}
        dataKey="live_classes"
        search={false}
        filters={[{ name: 'status', label: 'Status', options: ['scheduled', 'live', 'completed', 'cancelled'] }]}
        renderAbove={(data) =>
          data &&
          !data.platforms?.zoom &&
          !data.platforms?.webinar_gg && (
            <p className="bg-amber-50 px-4 py-2 text-sm text-amber-800">
              Neither Zoom nor webinar.gg is set up - paste meeting links yourself, or connect a platform in Admin &gt; Settings (Zoom / Meetings).
            </p>
          )
        }
        empty="No live classes scheduled."
        columns={[
          { key: 'title', header: 'Class', render: (c) => <span className="font-medium text-slate-900">{c.title}</span> },
          { key: 'course', header: 'Course', render: (c) => c.course?.title },
          {
            key: 'tutors',
            header: 'Tutors',
            render: (c) => {
              const list = c.tutors?.length ? c.tutors : c.tutor ? [c.tutor] : [];
              return list.map((t) => fullName(t) + (t.id === c.tutor_id && list.length > 1 ? ' (host)' : '')).join(', ') || '-';
            }
          },
          { key: 'scheduled_start', header: 'Starts', render: (c) => formatDateTime(c.scheduled_start) },
          {
            key: 'platform',
            header: 'Platform',
            render: (c) => (
              <Badge tone={c.meeting_provider === 'webinar_gg' ? 'blue' : c.meeting_provider === 'zoom' ? 'green' : 'gray'}>
                {PLATFORM_LABELS[c.meeting_provider] || 'Zoom'}
                {c.meeting_type === 'webinar' && c.meeting_provider === 'zoom' ? ' webinar' : ''}
              </Badge>
            )
          },
          { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
          { key: 'recording', header: 'Recording', render: (c) => <RecordingBadge liveClass={c} /> },
          {
            key: 'actions',
            header: '',
            render: (c) => (
              <div className="flex justify-end gap-2">
                {['scheduled', 'live'].includes(c.status) && (
                  <>
                    <Button size="sm" onClick={() => start(c)}>
                      Start
                    </Button>
                    <Button size="sm" variant="ghost" onClick={async () => {
                      const ending = c.status === 'live';
                      const ok = await ask({ title: ending ? 'End this class?' : 'Cancel this class?', message: ending ? 'The live class will be marked as completed.' : 'Students will no longer be able to join.', confirmLabel: ending ? 'End class' : 'Cancel class', cancelLabel: 'Go back', tone: 'warning' });
                      if (ok) setStatus.mutate({ id: c.id, status: ending ? 'completed' : 'cancelled' });
                    }}>
                      {c.status === 'live' ? 'End' : 'Cancel'}
                    </Button>
                  </>
                )}
                {c.status !== 'cancelled' && c.recording_status !== 'uploading' && (c.meeting_provider !== 'zoom' || c.recording_status === 'failed') && (
                  <Button size="sm" variant="ghost" title="Paste the MP4 link of the recording" onClick={() => setRecordingFor(c)}>
                    Recording
                  </Button>
                )}
                {c.status !== 'live' && (
                  <Button size="sm" variant="ghost" onClick={async () => (await ask({ title: 'Delete class?', message: 'This class will be deleted.', confirmLabel: 'Delete' })) && remove.mutate(c.id)}>
                    Delete
                  </Button>
                )}
              </div>
            )
          }
        ]}
      />
      <Modal open={creating} onClose={() => setCreating(false)} title="Schedule a live class" size="lg">
        {creating && <LiveClassForm role={role} onDone={() => setCreating(false)} />}
      </Modal>
      <Modal open={Boolean(recordingFor)} onClose={() => setRecordingFor(null)} title={recordingFor ? `Recording - ${recordingFor.title}` : ''}>
        {recordingFor && <RecordingLinkForm role={role} liveClass={recordingFor} onDone={() => setRecordingFor(null)} />}
      </Modal>
    </>
  );
}

/** Paste the MP4 link of a recording (webinar.gg download link, or any https MP4): it is copied to Vimeo into the course. */
function RecordingLinkForm({ role, liveClass, onDone }) {
  const m = manage(role);
  const [url, setUrl] = useState(liveClass.external_recording_url || '');
  const save = useApiMutation(() => put(m.liveClassRecordingUrl(liveClass.id), { url, replace: liveClass.recording_status === 'uploaded' }), {
    invalidate: [builderKeys.liveClasses(role)],
    onSuccess: onDone
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <p className="text-sm text-slate-600">
        {liveClass.meeting_provider === 'webinar_gg'
          ? 'webinar.gg normally sends the recording by itself after the class. If it did not arrive, copy the MP4 download link of the recording from webinar.gg and paste it here.'
          : 'Paste the https link of the MP4 file of the recording.'}{' '}
        It is copied to Vimeo and added to the class in the course, like an automatic recording.
      </p>
      {liveClass.recording_error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{liveClass.recording_error}</p>}
      <Field label="MP4 link" htmlFor="rec_url" required>
        <Input id="rec_url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." required />
      </Field>
      <Button type="submit" loading={save.isPending} disabled={!/^https:\/\//i.test(url)}>
        Save recording link
      </Button>
    </form>
  );
}

function LiveClassForm({ role, onDone }) {
  const m = manage(role);
  const isAdmin = role === 'admin';
  const { user } = useAuth();
  // Always reload when the form opens: course assignments may have changed since the page loaded.
  const courses = useQuery({
    queryKey: builderKeys.courses(role).concat('options'),
    queryFn: () => get(isAdmin ? EP.admin.courses : m.courses, { limit: 100 }).then((r) => r.data.courses),
    staleTime: 0,
    refetchOnMount: 'always'
  });
  const courseHint = courses.isLoading
    ? 'Loading courses...'
    : courses.isError
      ? `Could not load courses: ${getErrorMessage(courses.error)}`
      : !courses.data?.length
        ? isAdmin
          ? 'There are no courses yet. Create a course first.'
          : 'You are not assigned to any course yet. Ask an admin to add you as a tutor of the course (Admin > Courses > course > Tutors).'
        : undefined;
  const [v, setV] = useState({ notify_students: true, course_id: '', place: '', title: '', description: '', scheduled_start: '', scheduled_end: '', zoom_join_url: '', meeting_provider: '', meeting_type: '' });
  // Which platforms are connected, and the defaults from Settings > Meetings.
  const platforms = useQuery({ queryKey: [...builderKeys.liveClasses(role), 'platforms'], queryFn: () => get(m.liveClasses, { limit: 1 }).then((r) => r.data.platforms) });
  const p = platforms.data || {};
  const fallback = [p.default_provider, 'zoom', 'webinar_gg'].find((x) => x && x !== 'manual' && p[x]) || 'manual';
  const provider = v.meeting_provider || fallback;
  const type = provider === 'webinar_gg' ? 'webinar' : v.meeting_type || p.default_type || 'meeting';
  const [picked, setPicked] = useState({ ids: [], mainId: null });
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));

  // Only tutors assigned to the selected course can take the class.
  const courseTutors = useQuery({
    queryKey: [...builderKeys.course(role, v.course_id), 'tutors'],
    queryFn: () => get(m.course(v.course_id)).then((r) => r.data.course.tutors || []),
    enabled: Boolean(v.course_id)
  });

  const selectCourse = (e) => {
    setV((s) => ({ ...s, course_id: e.target.value, place: '' }));
    // A tutor scheduling a class is always its host; admins choose.
    setPicked(isAdmin ? { ids: [], mainId: null } : { ids: [user.id], mainId: user.id });
  };

  // Where the class goes: an existing lesson ("l:<id>", e.g. "Class 5 - Masking") or a new lesson at the end
  // of a module ("s:<id>"). Its recording is attached to that lesson afterwards.
  const modules = useQuery({
    queryKey: builderKeys.curriculum(role, v.course_id),
    queryFn: () => get(m.curriculum(v.course_id)).then((r) => r.data.sections),
    enabled: Boolean(v.course_id)
  });

  // Picking a lesson fills in the class title from it (still editable).
  const choosePlace = (e) => {
    const place = e.target.value;
    const lesson = place.startsWith('l:') ? (modules.data || []).flatMap((sec) => sec.lectures || []).find((l) => String(l.id) === place.slice(2)) : null;
    setV((s) => ({ ...s, place, title: lesson && !s.title ? lesson.title : s.title }));
  };

  // Admin with a single-tutor course: that tutor is preselected.
  const tutors = courseTutors.data || [];
  const effective = isAdmin && !picked.ids.length && tutors.length === 1 ? { ids: [tutors[0].id], mainId: tutors[0].id } : picked;

  const save = useApiMutation(
    () =>
      post(m.liveClasses, {
        ...v,
        place: undefined,
        section_id: v.place.startsWith('s:') ? v.place.slice(2) : undefined,
        lecture_id: v.place.startsWith('l:') ? v.place.slice(2) : undefined,
        scheduled_start: new Date(v.scheduled_start).toISOString(),
        scheduled_end: new Date(v.scheduled_end).toISOString(),
        zoom_join_url: provider === 'manual' ? v.zoom_join_url : undefined,
        meeting_provider: provider,
        meeting_type: type,
        tutor_ids: effective.ids,
        tutor_id: effective.mainId || undefined
      }),
    { invalidate: [builderKeys.liveClasses(role)], onSuccess: onDone }
  );

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Course" htmlFor="lc_course" required className="sm:col-span-2" error={courses.isError ? courseHint : undefined} hint={courses.isError ? undefined : courseHint}>
        <Select id="lc_course" value={v.course_id} onChange={selectCourse} required>
          <option value="">{courses.isLoading ? 'Loading courses...' : 'Select a course'}</option>
          {courses.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label="Place in"
        htmlFor="lc_section"
        required
        hint="Pick the lesson this class is for (students see it there with a LIVE badge and the recording is added to it), or add it as a new lesson at the end of a module."
        className="sm:col-span-2"
      >
        <Select id="lc_section" value={v.place} onChange={choosePlace} required disabled={!v.course_id || modules.isPending}>
          <option value="">{!v.course_id ? 'Select a course first' : modules.isPending ? 'Loading lessons...' : 'Select a lesson'}</option>
          {(modules.data || []).map((sec) => (
            <optgroup key={sec.id} label={`${sec.title}${sec.status === 'inactive' ? ' (hidden from students)' : ''}`}>
              {(sec.lectures || []).map((l) => (
                <option key={l.id} value={`l:${l.id}`}>
                  {l.title}
                  {l.lecture_type === 'live_class' ? ' (live class)' : ''}
                  {l.status && l.status !== 'published' ? ` (${l.status})` : ''}
                </option>
              ))}
              <option value={`s:${sec.id}`}>+ New lesson at the end of {sec.title}</option>
            </optgroup>
          ))}
        </Select>
        {v.course_id && modules.isSuccess && !modules.data.length && (
          <p className="mt-1.5 text-xs text-amber-700">This course has no modules yet. Add one in the course Curriculum first.</p>
        )}
      </Field>
      {v.course_id && (
        <Field
          label={isAdmin ? 'Tutors' : 'Co-tutors'}
          required={isAdmin}
          hint={isAdmin ? 'Select one or more tutors. The host starts the Zoom meeting.' : 'You are the host. Optionally add other tutors of this course.'}
          className="sm:col-span-2"
        >
          {courseTutors.isPending ? (
            <p className="text-sm text-slate-500">Loading tutors...</p>
          ) : (
            <TutorPicker
              tutors={tutors}
              value={effective}
              onChange={setPicked}
              locked={isAdmin ? [] : [user.id]}
              empty={
                isAdmin ? (
                  <>
                    This course has no tutors yet.{' '}
                    <Link href={`/admin/courses/${v.course_id}`} className="text-brand-700 hover:underline">
                      Assign tutors to the course
                    </Link>{' '}
                    first.
                  </>
                ) : (
                  'No other tutors on this course.'
                )
              }
            />
          )}
        </Field>
      )}
      <Field label="Title" htmlFor="lc_title" required className="sm:col-span-2">
        <Input id="lc_title" value={v.title} onChange={set('title')} required />
      </Field>
      <Field label="Starts" htmlFor="lc_start" required>
        <Input id="lc_start" type="datetime-local" value={v.scheduled_start} onChange={set('scheduled_start')} required />
      </Field>
      <Field label="Ends" htmlFor="lc_end" required>
        <Input id="lc_end" type="datetime-local" value={v.scheduled_end} onChange={set('scheduled_end')} required />
      </Field>
      <Field label="Description" htmlFor="lc_description" className="sm:col-span-2">
        <Textarea id="lc_description" rows={3} value={v.description} onChange={set('description')} />
      </Field>
      <Field label="Platform" htmlFor="lc_provider" hint={provider === 'manual' ? 'Paste the link of a meeting you created yourself.' : `The ${PLATFORM_LABELS[provider]} room is created automatically and its recording is copied to the course.`}>
        <Select id="lc_provider" value={provider} onChange={set('meeting_provider')}>
          <option value="zoom" disabled={!p.zoom}>
            Zoom{p.zoom ? '' : ' (not set up)'}
          </option>
          <option value="webinar_gg" disabled={!p.webinar_gg}>
            webinar.gg{p.webinar_gg ? '' : ' (not set up)'}
          </option>
          <option value="manual">Own link</option>
        </Select>
      </Field>
      <Field label="Type" htmlFor="lc_type" hint={provider === 'zoom' && type === 'webinar' ? 'Zoom webinars need the Zoom Webinar add-on.' : provider === 'webinar_gg' ? 'webinar.gg rooms are webinars.' : undefined}>
        <Select id="lc_type" value={type} onChange={set('meeting_type')} disabled={provider !== 'zoom'}>
          <option value="meeting">Meeting (everyone can talk)</option>
          <option value="webinar">Webinar (host presents)</option>
        </Select>
      </Field>
      {provider === 'manual' && (
        <Field label="Meeting link" htmlFor="lc_url" required className="sm:col-span-2">
          <Input id="lc_url" type="url" value={v.zoom_join_url} onChange={set('zoom_join_url')} placeholder="https://..." required />
        </Field>
      )}
      <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2">
        <input type="checkbox" className="mt-0.5 size-4 rounded border-slate-300" checked={v.notify_students} onChange={(e) => setV((s) => ({ ...s, notify_students: e.target.checked }))} />
        <span>
          Tell the students now
          <span className="block text-xs text-slate-500">Everyone enrolled in the course gets a notification and an email (and WhatsApp, if set up) with the class details. Reminders before the class are sent either way.</span>
        </span>
      </label>
      <div className="sm:col-span-2">
        <Button type="submit" loading={save.isPending} disabled={isAdmin && !effective.ids.length}>
          Schedule
        </Button>
      </div>
    </form>
  );
}

