/**
 * Adds the class-by-class curriculum of the Premiere Pro, After Effects and Photoshop courses.
 * Each course gets one module, "Classes", and every "Class N - ..." is a lesson (topic) in it, in order,
 * so students see the list and the "Start course" button. Attach the recording of a class to its lesson
 * later in Videos > "Place in" > the lesson.
 *
 *   npm run curriculum:seed -- --dry-run     (shows what would change, writes nothing)
 *   npm run curriculum:seed
 *
 * Safe to re-run: a lesson in the module that starts with "Class N" is kept (its title is corrected if it
 * differs), missing ones are added. Lessons and modules you added yourself are left alone. Empty
 * "Class N - ..." modules made by the first version of this script are removed (only when nothing is
 * in them). Courses are found by slug, else by a title keyword. Uses DB_* from .env.
 */
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const DRY = process.argv.includes('--dry-run');
const MODULE_TITLE = 'Classes';

const CURRICULUM = [
  {
    slug: 'premiere-pro-a-to-z',
    keyword: 'premiere',
    classes: [
      'Introduction to Video Editing & Premiere Pro Interface',
      'Understanding Timeline & Basic Editing',
      'Trimming & Advanced Editing Techniques',
      'Working with Audio',
      'Video Transitions',
      'Titles and Text Animation',
      'Color Correction & Color Grading',
      'Color Correction & Color Grading 2',
      'Effects & Motion Graphics',
      'Speed Control, Ramping & Creative Editing',
      'Multicam Editing & Advanced Workflow',
      'Exporting & Delivering Final Video',
      'Final Project & Professional Editing Workflow'
    ]
  },
  {
    slug: 'after-effects-ai-tools',
    keyword: 'after effects',
    classes: [
      'Introduction to After Effects & Interface',
      'Composition Settings & Timeline Basics',
      'Transform Properties & Keyframe Animation',
      'Graph Editor & Smooth Motion',
      'Text Animation for YouTube Videos',
      'Shape Layers & Motion Graphics',
      'Masks & Layer Visibility',
      'Track Mattes & Advanced Layer Compositing',
      'Motion Blur & Realistic Movement',
      'Effects & Presets',
      'Green Screen (Keying)',
      'Tracking & Motion Tracking',
      '3D Layers & Camera Movement',
      'Using After Effects with Premiere Pro',
      'Map Animation with GeoLayers',
      'Exporting & Rendering',
      'AI Tools Overview for Video Creators',
      'AI Video Generation & B-Roll Creation',
      "Secret AI Workflow (Most Editors Don't Know This)"
    ]
  },
  {
    slug: 'photoshop-thumbnails-posters-branding',
    keyword: 'photoshop',
    classes: [
      'Introduction & Thumbnail Basics',
      'Photoshop Basics for Thumbnails',
      'Thumbnail Design Roadmap',
      'Thumbnail Planning & Pre-Production',
      'Thumbnail Design & Finalization'
    ]
  }
];

const { sequelize, Course, CourseSection, Lecture, LiveClass, Quiz, RecordedVideo } = await import('../models/index.js');
const { Op } = await import('sequelize');

const classNo = (title) => {
  const m = /^\s*class\s*(\d+)\b/i.exec(title || '');
  return m ? Number(m[1]) : null;
};

const findCourse = async ({ slug, keyword }) => {
  const bySlug = await Course.findOne({ where: { slug } });
  if (bySlug) return bySlug;
  const matches = await Course.findAll({ where: { title: { [Op.like]: `%${keyword}%` } } });
  if (matches.length === 1) return matches[0];
  console.log(`  ! ${matches.length ? `${matches.length} courses match "${keyword}"` : `no course matches "${keyword}"`} - skipped`);
  return null;
};

/** True when nothing (lesson, video, quiz, live class) is placed in the module. */
const isEmptySection = async (id) => {
  const where = { section_id: id };
  const counts = await Promise.all([Lecture.count({ where }), RecordedVideo.count({ where }), Quiz.count({ where }), LiveClass.count({ where })]);
  return counts.every((n) => n === 0);
};

const stats = { lessons: 0, renamed: 0, modules: 0, removed: 0 };
try {
  for (const entry of CURRICULUM) {
    console.log(`\n${entry.slug}`);
    const course = await findCourse(entry);
    if (!course) continue;
    console.log(`  course #${course.id} "${course.title}"`);
    const titles = new Set(entry.classes.map((name, i) => `Class ${i + 1} – ${name}`));

    await sequelize.transaction(async (transaction) => {
      const sections = await CourseSection.findAll({ where: { course_id: course.id }, order: [['sort_order', 'ASC']], transaction });

      // Empty "Class N - ..." modules from the earlier one-module-per-class layout.
      for (const s of sections.filter((x) => titles.has(x.title))) {
        if (!(await isEmptySection(s.id))) {
          console.log(`  ! module "${s.title}" has content - kept`);
          continue;
        }
        console.log(`  - module ${s.title}`);
        if (!DRY) await s.destroy({ transaction });
        stats.removed += 1;
      }

      let module = sections.find((s) => s.title.trim().toLowerCase() === MODULE_TITLE.toLowerCase());
      if (!module) {
        console.log(`  + module "${MODULE_TITLE}"`);
        stats.modules += 1;
        if (!DRY) module = await CourseSection.create({ course_id: course.id, title: MODULE_TITLE, sort_order: 0, status: 'active' }, { transaction });
      }
      const lectures = module?.id ? await Lecture.findAll({ where: { section_id: module.id }, transaction }) : [];
      const byNo = new Map(lectures.filter((l) => classNo(l.title)).map((l) => [classNo(l.title), l]));

      for (const [i, name] of entry.classes.entries()) {
        const n = i + 1;
        const title = `Class ${n} – ${name}`;
        const found = byNo.get(n);
        if (!found) {
          console.log(`  + ${title}`);
          stats.lessons += 1;
          if (!DRY) await Lecture.create({ section_id: module.id, title, lecture_type: 'video', sort_order: n, status: 'published' }, { transaction });
        } else if (found.title !== title || found.sort_order !== n) {
          console.log(`  ~ ${found.title}  ->  ${title}`);
          stats.renamed += 1;
          if (!DRY) await found.update({ title, sort_order: n }, { transaction });
        } else {
          console.log(`  = ${title}`);
        }
      }
    });
  }
  const verb = DRY ? '[dry run] would change: ' : 'Done: ';
  console.log(`\n${verb}${stats.lessons} lesson(s) added, ${stats.renamed} renamed, ${stats.modules} module(s) added, ${stats.removed} empty module(s) removed.`);
} finally {
  await sequelize.close();
}
