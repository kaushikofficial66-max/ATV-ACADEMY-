import { Op } from 'sequelize';
import { LiveClass, LiveClassParticipant, Enrollment, Lecture, CourseSection, RecordedVideo } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { getSetting } from './settingsService.js';
import { recordProgressActivity } from './progressService.js';

/**
 * After a class ends: enrolled students without a join record are recorded
 * as absent, and "registered" participants who never joined become absent.
 */
export const markAbsentees = async (liveClass) => {
  const enrolled = await Enrollment.findAll({
    where: {
      course_id: liveClass.course_id,
      status: { [Op.in]: ['active', 'completed'] },
      enrolled_at: { [Op.lte]: liveClass.scheduled_end }
    },
    attributes: ['user_id']
  });
  const existing = new Set(
    (await LiveClassParticipant.findAll({ where: { live_class_id: liveClass.id }, attributes: ['user_id'] })).map((p) => p.user_id)
  );
  const rows = enrolled
    .filter((e) => !existing.has(e.user_id))
    .map((e) => ({ live_class_id: liveClass.id, user_id: e.user_id, attendance_status: 'absent' }));
  if (rows.length) await LiveClassParticipant.bulkCreate(rows, { ignoreDuplicates: true });
  await LiveClassParticipant.update(
    { attendance_status: 'absent' },
    { where: { live_class_id: liveClass.id, attendance_status: 'registered' } }
  );
};

/** The module a class is placed in; throws 400 if it is not a module of this course. */
export const assertClassSection = async (courseId, sectionId) => {
  const section = await CourseSection.findByPk(sectionId);
  if (!section || Number(section.course_id) !== Number(courseId)) throw ApiError.badRequest('section_id must be a module of this course.');
  return section;
};

/**
 * An existing lesson of the course (e.g. "Class 5 - Masking" from the curriculum) that the class is held for.
 * The class and later its recording are attached to that lesson instead of a new one. A lesson can have only
 * one upcoming class at a time.
 */
export const assertClassLesson = async (courseId, lectureId, { exceptLiveClassId = null } = {}) => {
  const lecture = await Lecture.findByPk(lectureId, { include: [{ model: CourseSection, as: 'section', attributes: ['id', 'course_id'] }] });
  if (!lecture || Number(lecture.section?.course_id) !== Number(courseId)) throw ApiError.badRequest('lecture_id must be a lesson of this course.');
  const busy = await LiveClass.findOne({
    where: { lecture_id: lecture.id, status: { [Op.in]: ['scheduled', 'live'] }, ...(exceptLiveClassId && { id: { [Op.ne]: exceptLiveClassId } }) },
    attributes: ['id', 'title']
  });
  if (busy) throw ApiError.conflict(`The lesson "${lecture.title}" already has an upcoming live class ("${busy.title}").`);
  return lecture;
};

/**
 * Creates the "live class" lecture students see in the module list (with a LIVE badge) and links it
 * to the class. The recording is attached to this same lecture later. Returns the lecture.
 */
export const createClassLecture = async (liveClass, { transaction = null } = {}) => {
  const last = (await Lecture.max('sort_order', { where: { section_id: liveClass.section_id }, transaction })) || 0;
  const lecture = await Lecture.create(
    {
      section_id: liveClass.section_id,
      title: liveClass.title,
      description: liveClass.description || null,
      lecture_type: 'live_class',
      sort_order: last + 1,
      status: 'published'
    },
    { transaction }
  );
  await LiveClass.update({ lecture_id: lecture.id }, { where: { id: liveClass.id }, transaction });
  liveClass.lecture_id = lecture.id;
  return lecture;
};

/** Keeps the lecture's title / description in step with the class. */
export const syncClassLecture = async (liveClass) => {
  if (!liveClass.lecture_id) return;
  await Lecture.update({ title: liveClass.title, description: liveClass.description || null }, { where: { id: liveClass.lecture_id, lecture_type: 'live_class' } });
};

/** Cancelled / deleted class: remove its lecture unless a recording is already attached to it. */
export const removeClassLectureIfEmpty = async (liveClass) => {
  if (!liveClass.lecture_id) return;
  // A curriculum lesson the class was scheduled for is never deleted; the link stays so a rescheduled class
  // goes back into it (students do not see cancelled classes).
  const lecture = await Lecture.findByPk(liveClass.lecture_id, { attributes: ['id', 'lecture_type'] });
  if (lecture && lecture.lecture_type !== 'live_class') return;
  const hasVideo = await RecordedVideo.findOne({ where: { lecture_id: liveClass.lecture_id }, attributes: ['id'] });
  if (!hasVideo) {
    await Lecture.destroy({ where: { id: liveClass.lecture_id, lecture_type: 'live_class' } });
    await LiveClass.update({ lecture_id: null }, { where: { id: liveClass.id } });
    liveClass.lecture_id = null;
  }
};

/** Join is allowed from N minutes before start until the scheduled end (or while live). */
export const joinWindow = async (liveClass) => {
  const minutes = Number(await getSetting('live_class_join_window_minutes')) || 15;
  const opensAt = new Date(new Date(liveClass.scheduled_start).getTime() - minutes * 60 * 1000);
  const now = new Date();
  const canJoin = liveClass.status === 'live' || (liveClass.status === 'scheduled' && now >= opensAt && now <= new Date(liveClass.scheduled_end));
  return { can_join: canJoin, join_opens_at: opensAt };
};

/**
 * Records that a student joined (attendance + the progress increment of the 90% rule).
 * Used by the Join button and by the personal join links in reminder messages.
 */
export const recordLiveClassJoin = async (liveClass, userId, enrollment) => {
  const [participant] = await LiveClassParticipant.findOrCreate({
    where: { live_class_id: liveClass.id, user_id: userId },
    defaults: { live_class_id: liveClass.id, user_id: userId }
  });
  await participant.update({ attendance_status: 'joined', joined_at: participant.joined_at || new Date() });
  return recordProgressActivity({ enrollment, type: 'live_class_join', referenceId: liveClass.id });
};

export default { markAbsentees, assertClassSection, createClassLecture, syncClassLecture, removeClassLectureIfEmpty, joinWindow, recordLiveClassJoin };
