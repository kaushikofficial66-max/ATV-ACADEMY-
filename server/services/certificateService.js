import fs from 'fs';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import { Certificate, Course, User, Enrollment } from '../models/index.js';
import { generateCertificateNumber, fullName } from '../utils/helpers.js';
import { getSetting } from './settingsService.js';
import { notifyUser, getUserIdsByRole, notifyUsers } from './notificationService.js';
import { getTutorIdsForCourse } from './courseService.js';
import { fetchLogo } from './invoiceService.js';

/** Statuses in which the student can see and download the certificate. */
export const DOWNLOADABLE_STATUSES = ['approved', 'issued'];

/**
 * Creates the pending certificate for a completed enrollment (idempotent) and
 * notifies the course tutors that it is waiting for their approval.
 */
export const ensurePendingCertificate = async (enrollment) => {
  const existing = await Certificate.findOne({ where: { enrollment_id: enrollment.id } });
  if (existing) return existing;

  let certificate;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      certificate = await Certificate.create({
        certificate_number: generateCertificateNumber(),
        user_id: enrollment.user_id,
        course_id: enrollment.course_id,
        enrollment_id: enrollment.id,
        status: 'pending'
      });
      break;
    } catch (error) {
      if (error.name !== 'SequelizeUniqueConstraintError') throw error;
      const raced = await Certificate.findOne({ where: { enrollment_id: enrollment.id } });
      if (raced) return raced;
    }
  }

  const [course, student] = await Promise.all([
    Course.findByPk(enrollment.course_id, { attributes: ['id', 'title'] }),
    User.findByPk(enrollment.user_id, { attributes: ['first_name', 'last_name'] })
  ]);
  const tutorIds = await getTutorIdsForCourse(enrollment.course_id);
  const recipients = tutorIds.length ? tutorIds : await getUserIdsByRole('admin');
  await notifyUsers(recipients, {
    title: 'Certificate awaiting approval',
    message: `${fullName(student)} completed "${course?.title}". Please review and approve the certificate.`,
    type: 'certificate_pending',
    reference_type: 'certificate',
    reference_id: certificate.id
  });
  return certificate;
};

/**
 * Phase 3 of the 90% rule: when the course is completed (project approved),
 * the certificate is created and issued immediately so the student can view
 * and download it. Idempotent; re-issues a revoked certificate only when
 * `reissue` is true.
 */
export const issueCompletionCertificate = async (enrollment, approverId = null, { reissue = false } = {}) => {
  let certificate = await Certificate.findOne({ where: { enrollment_id: enrollment.id } });
  if (!certificate) {
    for (let attempt = 0; attempt < 3 && !certificate; attempt += 1) {
      try {
        certificate = await Certificate.create({
          certificate_number: generateCertificateNumber(),
          user_id: enrollment.user_id,
          course_id: enrollment.course_id,
          enrollment_id: enrollment.id,
          status: 'pending'
        });
      } catch (error) {
        if (error.name !== 'SequelizeUniqueConstraintError') throw error;
        certificate = await Certificate.findOne({ where: { enrollment_id: enrollment.id } });
      }
    }
  }
  if (DOWNLOADABLE_STATUSES.includes(certificate.status)) return certificate;
  if (certificate.status === 'revoked' && !reissue) return certificate;
  return issueCertificate(certificate, approverId);
};

/** Approves (issues) a certificate. Used by tutors and admins. */
export const issueCertificate = async (certificate, approverId) => {
  await certificate.update({
    status: 'issued',
    approved_by: approverId,
    issue_date: new Date(),
    certificate_url: `/api/v1/student/certificates/${certificate.id}/download`
  });
  const course = await Course.findByPk(certificate.course_id, { attributes: ['title'] });
  await notifyUser(certificate.user_id, {
    title: 'Your certificate is ready',
    message: `Your certificate for "${course?.title}" has been approved and is ready to download.`,
    type: 'certificate_issued',
    reference_type: 'certificate',
    reference_id: certificate.id
  });
  return certificate;
};

/** Loads everything required to render the certificate PDF. */
export const loadCertificateForRender = async (where) =>
  Certificate.findOne({
    where,
    include: [
      { model: Course, as: 'course', attributes: ['id', 'title', 'duration_minutes', 'level'] },
      { model: User, as: 'student', attributes: ['id', 'first_name', 'last_name'] },
      { model: User, as: 'approver', attributes: ['id', 'first_name', 'last_name'] },
      { model: Enrollment, as: 'enrollment', attributes: ['id', 'completed_at'] }
    ]
  });

// --- Certificate design ------------------------------------------------------------------------
// Text on the left; a navy panel on the right separated by a curved saffron/gold ribbon; a gold
// award seal at the top right; the white ATV logo on the panel. Brand palette: royal blue,
// saffron, gold.
const C = {
  sky: '#1962d0',
  blue: '#0a45a9',
  royal: '#023489',
  deep: '#002667',
  navy: '#061a4a',
  saffron: '#fd6011',
  marigold: '#ed4e04',
  ember: '#b8380a',
  gold: '#ffb547',
  goldLight: '#ffd27a',
  ink: '#1e293b',
  muted: '#5b6b82',
  label: '#64748b',
  rule: '#cbd5e1',
  paper: '#fbfcfe'
};

const FONT_DIR = fileURLToPath(new URL('../assets/fonts/', import.meta.url));
const FONTS = {
  regular: ['Poppins-Regular.ttf', 'Helvetica'],
  medium: ['Poppins-Medium.ttf', 'Helvetica'],
  semibold: ['Poppins-SemiBold.ttf', 'Helvetica-Bold'],
  bold: ['Poppins-Bold.ttf', 'Helvetica-Bold'],
  script: ['GreatVibes-Regular.ttf', 'Times-Italic']
};

/** Owner signature bundled with the app (transparent PNG); used when no signature URL is configured. */
const BUNDLED_SIGNATURE = fileURLToPath(new URL('../assets/certificate/owner-signature.png', import.meta.url));

/** Registers the bundled brand fonts (Poppins + a script for names); falls back to the PDF standard fonts. */
const registerFonts = (doc) => {
  for (const [name, [file, fallback]] of Object.entries(FONTS)) {
    const path = `${FONT_DIR}${file}`;
    doc.registerFont(name, fs.existsSync(path) ? path : fallback);
  }
};

/** Largest font size (<= max, >= min) at which `text` fits in `width` on one line. */
const fitFontSize = (doc, text, font, max, min, width) => {
  let size = max;
  doc.font(font);
  while (size > min && doc.fontSize(size).widthOfString(text) > width) size -= 1;
  return size;
};

/** Signature image: the configured URL, otherwise the bundled owner signature. */
const loadSignature = async () => {
  const url = String((await getSetting('certificate_signature_url')) || '').trim();
  if (url) return fetchLogo(url);
  return fs.existsSync(BUNDLED_SIGNATURE) ? fs.readFileSync(BUNDLED_SIGNATURE) : null;
};

// The ribbon's two edges (cubic Béziers from the top edge to the bottom edge of the page).
const RIBBON_LEFT = [[585, 0], [478, 205], [540, 430], [662, 595.28]];
const RIBBON_RIGHT = [[642, 0], [560, 192], [604, 420], [738, 595.28]];
const RIBBON_SHINE = [[606, 0], [508, 200], [566, 426], [690, 595.28]];

const curve = (doc, [p0, c1, c2, p3], { move = true } = {}) => {
  if (move) doc.moveTo(...p0);
  else doc.lineTo(...p0);
  doc.bezierCurveTo(...c1, ...c2, ...p3);
};
const reversed = ([p0, c1, c2, p3]) => [p3, c2, c1, p0];

/** Navy panel + curved saffron/gold ribbon (the reference's wave, in brand colours). */
const drawWave = (doc, W, H) => {
  // navy panel to the right of the ribbon
  doc.save();
  curve(doc, RIBBON_RIGHT);
  doc.lineTo(W, H).lineTo(W, 0).closePath();
  doc.fill(doc.linearGradient(600, 0, W, H).stop(0, C.royal).stop(0.55, C.deep).stop(1, C.navy));
  doc.restore();
  // soft blue light at the top of the panel
  doc.save();
  curve(doc, RIBBON_RIGHT);
  doc.lineTo(W, H).lineTo(W, 0).closePath();
  doc.fill(doc.radialGradient(W - 90, 40, 0, W - 90, 40, 300).stop(0, C.sky, 0.45).stop(1, C.sky, 0));
  doc.restore();
  // the ribbon: saffron body
  doc.save();
  curve(doc, RIBBON_LEFT);
  curve(doc, reversed(RIBBON_RIGHT), { move: false });
  doc.closePath();
  doc.fill(doc.linearGradient(520, 0, 700, H).stop(0, C.gold).stop(0.35, C.saffron).stop(0.75, C.marigold).stop(1, C.ember));
  doc.restore();
  // highlight band along the inner edge for depth
  doc.save();
  curve(doc, RIBBON_LEFT);
  curve(doc, reversed(RIBBON_SHINE), { move: false });
  doc.closePath();
  doc.fill(doc.linearGradient(500, 0, 650, H).stop(0, C.goldLight, 0.85).stop(0.5, C.gold, 0.55).stop(1, C.saffron, 0.2));
  doc.restore();
  // thin dark outline on the paper side
  doc.save();
  doc.lineWidth(1.6).strokeColor(C.ember).strokeOpacity(0.7);
  curve(doc, RIBBON_LEFT);
  doc.stroke();
  doc.restore();
};

/** Gold rosette award seal with ribbons, royal-blue centre. */
const drawSeal = (doc, cx, cy, year) => {
  doc.save();
  const tail = doc.linearGradient(cx, cy + 20, cx, cy + 82).stop(0, C.gold).stop(1, '#d9861f');
  doc.polygon([cx - 24, cy + 30], [cx - 40, cy + 82], [cx - 27, cy + 74], [cx - 17, cy + 86], [cx - 4, cy + 36]).fill(tail);
  doc.polygon([cx + 24, cy + 30], [cx + 40, cy + 82], [cx + 27, cy + 74], [cx + 17, cy + 86], [cx + 4, cy + 36]).fill(tail);
  // scalloped gold rim (a 28-point star with shallow points)
  const points = [];
  for (let i = 0; i < 56; i += 1) {
    const r = i % 2 === 0 ? 52 : 47.5;
    const a = (Math.PI * i) / 28;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  doc.polygon(...points).fill(doc.linearGradient(cx - 52, cy - 52, cx + 52, cy + 52).stop(0, C.goldLight).stop(0.5, C.gold).stop(1, '#d9861f'));
  doc.circle(cx, cy, 41).fill(doc.linearGradient(cx, cy - 41, cx, cy + 41).stop(0, C.blue).stop(1, C.deep));
  doc.lineWidth(1).strokeColor(C.goldLight).circle(cx, cy, 36.5).stroke();
  doc.fillColor(C.goldLight).font('semibold').fontSize(7).text(String(year), cx - 40, cy - 22, { width: 80, align: 'center', characterSpacing: 1.5, lineBreak: false });
  doc.fillColor('#ffffff').font('bold').fontSize(17).text('ATV', cx - 40, cy - 13, { width: 80, align: 'center', lineBreak: false });
  doc.fillColor(C.goldLight).font('semibold').fontSize(6.5).text('CERTIFIED', cx - 40, cy + 8, { width: 80, align: 'center', characterSpacing: 1.6, lineBreak: false });
  doc.restore();
};

/**
 * Streams a landscape A4 certificate PDF to the response.
 * Logo, signature, signatory name and title come from Admin > Settings > Certificate; the owner
 * signature bundled in assets/certificate is used when no signature URL is set.
 */
export const streamCertificatePdf = async (certificate, res) => {
  const siteName = (await getSetting('site_name')) || 'ATV Academy';
  const frontendUrl = String((await getSetting('frontend_url')) || '').split(',')[0].trim().replace(/\/+$/, '');
  const [logo, signature] = await Promise.all([fetchLogo(String((await getSetting('certificate_logo_url')) || '').trim()), loadSignature()]);
  const signatoryName = String((await getSetting('certificate_signatory_name')) || '').trim();
  const signatoryTitle = String((await getSetting('certificate_signatory_title')) || '').trim();
  const issued = certificate.issue_date ? new Date(certificate.issue_date) : new Date();
  const issuedText = issued.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="certificate-${certificate.certificate_number}.pdf"`);

  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `Certificate ${certificate.certificate_number}`, Author: siteName } });
  doc.pipe(res);
  registerFonts(doc);

  const W = doc.page.width;
  const H = doc.page.height;
  const X = 62; // text column
  const TW = 420;

  doc.rect(0, 0, W, H).fill(C.paper);
  drawWave(doc, W, H);
  drawSeal(doc, W - 112, 96, issued.getFullYear());

  // White logo on the navy panel (bottom right)
  let logoDrawn = false;
  if (logo) {
    try {
      doc.image(logo, W - 146, H - 116, { fit: [108, 70], align: 'center', valign: 'center' });
      logoDrawn = true;
    } catch (error) {
      console.error(`[Certificate] logo could not be drawn: ${error.message}`);
    }
  }
  if (!logoDrawn) doc.fillColor('#ffffff').font('bold').fontSize(16).text(siteName, W - 170, H - 96, { width: 140, align: 'center' });

  // ---- Heading -----------------------------------------------------------------------------------
  doc.fillColor(C.royal).font('bold').fontSize(50).text('CERTIFICATE', X - 2, 58, { characterSpacing: 1, lineBreak: false });
  doc.fillColor(C.marigold).font('medium').fontSize(17).text('OF COMPLETION', X, 120, { characterSpacing: 3.2, lineBreak: false });

  // ---- Recipient ---------------------------------------------------------------------------------
  doc.fillColor(C.ink).font('semibold').fontSize(11.5).text('PROUDLY PRESENTED TO', X, 190, { characterSpacing: 3, lineBreak: false });
  const student = fullName(certificate.student) || 'Student';
  const nameSize = fitFontSize(doc, student, 'script', 52, 30, TW);
  doc.fillColor(C.blue).font('script').fontSize(nameSize).text(student, X, 208 + (52 - nameSize) / 2, { width: TW, lineBreak: false });
  doc.lineWidth(1).strokeColor(C.rule).moveTo(X, 282).lineTo(X + TW, 282).stroke();

  // ---- Course + statement ------------------------------------------------------------------------
  doc.fillColor(C.ink).font('semibold').fontSize(8.5).text('FOR SUCCESSFULLY COMPLETING THE COURSE', X, 298, { characterSpacing: 1.6, lineBreak: false });
  const course = certificate.course?.title || '';
  doc.font('bold').fontSize(17);
  const courseSize = doc.heightOfString(course, { width: TW }) > 46 ? 14 : 17;
  doc.fillColor(C.marigold).fontSize(courseSize).text(course, X, 314, { width: TW });
  doc.fillColor(C.muted).font('regular').fontSize(9.5).text(
    `Awarded by ${siteName}, an initiative of Antariksh TV, in recognition of the dedication, skill and commitment shown in completing this programme.`,
    X,
    doc.y + 8,
    { width: TW, lineGap: 2.5 }
  );

  // ---- Footer: date | signature ------------------------------------------------------------------
  const LY = H - 92; // signature line
  const col = (cx, w) => [cx - w / 2, w];
  const [dx, dw] = col(X + 85, 170);
  const [sx, sw] = col(X + 315, 200);

  doc.fillColor(C.ink).font('medium').fontSize(11).text(issuedText, dx, LY - 20, { width: dw, align: 'center' });
  doc.lineWidth(0.9).strokeColor(C.ink).moveTo(dx + 10, LY).lineTo(dx + dw - 10, LY).stroke();
  doc.fillColor(C.label).font('semibold').fontSize(7.5).text('DATE', dx, LY + 7, { width: dw, align: 'center', characterSpacing: 2 });

  if (signature) {
    try {
      doc.image(signature, sx + 5, LY - 84, { fit: [sw - 10, 82], align: 'center', valign: 'bottom' });
    } catch (error) {
      console.error(`[Certificate] signature could not be drawn: ${error.message}`);
    }
  } else if (signatoryName) {
    doc.fillColor(C.royal).font('script').fontSize(26).text(signatoryName, sx, LY - 36, { width: sw, align: 'center', lineBreak: false });
  }
  doc.lineWidth(0.9).strokeColor(C.ink).moveTo(sx + 10, LY).lineTo(sx + sw - 10, LY).stroke();
  doc.fillColor(C.label).font('semibold').fontSize(7.5).text(signatoryName ? signatoryName.toUpperCase() : 'SIGNATURE', sx, LY + 7, { width: sw, align: 'center', characterSpacing: 2 });
  if (signatoryName && signatoryTitle) doc.fillColor(C.muted).font('regular').fontSize(7.5).text(signatoryTitle, sx, LY + 18, { width: sw, align: 'center' });

  // ---- Certificate ID + verification -------------------------------------------------------------
  const verify = frontendUrl ? `  ·  Verify at ${frontendUrl}/certificates/verify/${certificate.certificate_number}` : '';
  doc.fillColor(C.label).font('regular').fontSize(7).text(`Certificate ID: ${certificate.certificate_number}${verify}`, X, H - 34, { width: 470 });

  doc.end();
};

export default { ensurePendingCertificate, issueCompletionCertificate, issueCertificate, loadCertificateForRender, streamCertificatePdf, DOWNLOADABLE_STATUSES };
