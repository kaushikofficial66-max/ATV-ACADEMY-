/**
 * One-time move to the lesson-based progress rule (course % = completed lessons / all lessons x 90%).
 * Recalculates every ACTIVE enrollment from the lessons the student actually completed. Completed enrollments
 * (100%, certificate issued) are left as they are.
 *
 *   npm run progress:recalculate -- --dry-run     (lists old -> new, writes nothing)
 *   npm run progress:recalculate
 *
 * Side effects of a real run, same as when a student finishes a lesson: a student who has completed every
 * lesson of a course WITHOUT a final project gets the course completed + certificate; one who reaches 90% in a
 * course WITH a project is told the project is unlocked. Safe to re-run. Uses DB_* from .env.
 */
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const DRY = process.argv.includes('--dry-run');
const { Op } = await import('sequelize');
const { sequelize, Enrollment, LectureProgress, Course, User } = await import('../models/index.js');
const { recalculateCourseProgress, getCountableLectureIds, getProgressRules, lessonPercent } = await import('../services/progressService.js');

const rules = await getProgressRules();
const enrollments = await Enrollment.findAll({
  where: { status: 'active' },
  include: [
    { model: Course, as: 'course', attributes: ['id', 'title'] },
    { model: User, as: 'student', attributes: ['first_name', 'last_name', 'email'] }
  ],
  order: [['course_id', 'ASC'], ['id', 'ASC']]
});

const lessonsByCourse = new Map();
let changed = 0;
console.log(`${DRY ? '[dry run] ' : ''}${enrollments.length} active enrollment(s). Rule: completed lessons / all lessons x ${rules.cap}%\n`);
for (const e of enrollments) {
  if (!lessonsByCourse.has(e.course_id)) lessonsByCourse.set(e.course_id, await getCountableLectureIds(e.course_id));
  const ids = lessonsByCourse.get(e.course_id);
  const done = ids.length ? await LectureProgress.count({ where: { user_id: e.user_id, lecture_id: { [Op.in]: ids }, completed: true } }) : 0;
  const before = Number(e.completion_percentage) || 0;
  const after = DRY ? lessonPercent(done, ids.length, rules.cap) : Number((await recalculateCourseProgress(e.id))?.completion_percentage) || 0;
  if (before !== after) changed += 1;
  const who = [e.student?.first_name, e.student?.last_name].filter(Boolean).join(' ') || e.student?.email || `user ${e.user_id}`;
  console.log(`${before === after ? ' ' : '*'} ${e.course?.title || `course ${e.course_id}`} | ${who}: ${before}% -> ${after}% (${done} of ${ids.length} lessons)`);
}
console.log(`\n${changed} enrollment(s) ${DRY ? 'would change' : 'changed'}.`);
await sequelize.close();
