import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import type { Response } from 'express';
import type { StudentReport, ClassReport } from './grades.js';
import type { DocBranding } from './branding.js';

type Doc = PDFKit.PDFDocument;
/** Couleur de marque du document en cours (positionnée par applyBrand). */
let BLUE = '#065f46';
const GREY = '#6b7280';
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(2).replace('.', ','));
export const money = (n: number, cur = 'FCFA') => `${n.toLocaleString('fr-FR').replace(/ | /g, ' ')} ${cur}`;

export function sendPdf(res: Response, filename: string, build: (doc: Doc) => void) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: filename, Producer: 'Kalanje' } });
  res.setHeader('Content-Type', 'application/pdf');
  // Nom ASCII de repli + nom UTF-8 (RFC 5987) : les noms arabes ou accentués ne cassent plus l'en-tête
  const ascii = filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-') || 'document.pdf';
  res.setHeader('Content-Disposition', `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  doc.pipe(res);
  build(doc);
  doc.end();
}

type SchoolHead = { name: string; city?: string | null; phone?: string | null; motto?: string | null };

/** En-tête selon le style choisi dans la marque : bandeau coloré, minimal ou classique centré. */
function header(doc: Doc, school: SchoolHead, title: string, subtitle: string | undefined, b?: DocBranding) {
  BLUE = b?.color ?? '#065f46';
  const style = b?.headerStyle ?? 'band';
  const info = [school.city, school.phone].filter(Boolean).join(' · ');
  if (b?.watermark) {
    doc.save().rotate(-35, { origin: [300, 420] }).fillColor(BLUE).fillOpacity(0.06).font('Helvetica-Bold').fontSize(90)
      .text(b.watermark.toUpperCase(), 0, 380, { width: 600, align: 'center' }).restore();
  }
  if (style === 'classic') {
    if (b?.logo) doc.image(b.logo, 270, 24, { fit: [56, 56], align: 'center' });
    const y0 = b?.logo ? 86 : 30;
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(15).text(school.name.toUpperCase(), 40, y0, { width: 515, align: 'center' });
    doc.fillColor(GREY).font('Helvetica').fontSize(8.5).text([info, school.motto].filter(Boolean).join('  —  '), 40, y0 + 20, { width: 515, align: 'center' });
    doc.moveTo(40, y0 + 38).lineTo(555, y0 + 38).lineWidth(1.5).strokeColor(BLUE).stroke().moveTo(40, y0 + 41).lineTo(555, y0 + 41).lineWidth(0.5).stroke();
    doc.fillColor('black').font('Helvetica-Bold').fontSize(13).text(title, 40, y0 + 52, { width: 515, align: 'center' });
    if (subtitle) doc.font('Helvetica').fontSize(9.5).fillColor(GREY).text(subtitle, { width: 515, align: 'center' });
    doc.fillColor('black'); doc.y = y0 + 92; return;
  }
  const band = style === 'band';
  if (band) doc.rect(0, 0, doc.page.width, 90).fill(BLUE);
  else doc.rect(0, 86, doc.page.width, 3).fill(BLUE);
  const fg = band ? 'white' : '#0f172a';
  let x = 40;
  if (b?.logo) { doc.image(b.logo, 40, 17, { fit: [56, 56] }); x = 106; }
  doc.fillColor(fg).font('Helvetica-Bold').fontSize(16).text(school.name.toUpperCase(), x, 22, { width: 330 - (x - 40) });
  doc.font('Helvetica').fontSize(9).fillColor(band ? 'white' : GREY).text(info, x, 44, { width: 330 - (x - 40) });
  if (school.motto) doc.text(school.motto, x, 58, { width: 330 - (x - 40), oblique: true });
  doc.fillColor(band ? 'white' : BLUE).font('Helvetica-Bold').fontSize(14).text(title, 330, 26, { width: 225, align: 'right' });
  if (subtitle) doc.font('Helvetica').fontSize(10).fillColor(band ? 'white' : GREY).text(subtitle, 330, 46, { width: 225, align: 'right' });
  doc.fillColor('black').moveDown(0);
  doc.y = 110;
}

/** Signataire, signature et cachet de l'établissement. */
function signatureBlock(doc: Doc, x: number, y: number, b: DocBranding | undefined, fallbackTitle: string) {
  doc.fontSize(9).fillColor(GREY).text(b?.signatoryTitle || fallbackTitle, x, y, { width: 170, align: 'center' });
  if (b?.stamp) doc.image(b.stamp, x + 40, y + 14, { fit: [80, 80] });
  if (b?.signature) doc.image(b.signature, x + 25, y + 22, { fit: [120, 50] });
  if (b?.signatoryName) doc.fillColor('black').font('Helvetica-Bold').fontSize(9).text(b.signatoryName, x, y + 78, { width: 170, align: 'center' }).font('Helvetica');
}

function footer(doc: Doc, b?: DocBranding) {
  const parts = [b?.footerText, b?.showPoweredBy !== false ? `Document généré par ${b?.productName ?? 'Kalanjɛ'} le ${new Date().toLocaleDateString('fr-FR')}` : `Édité le ${new Date().toLocaleDateString('fr-FR')}`].filter(Boolean);
  doc.fontSize(7.5).fillColor(GREY).text(parts.join('  ·  '), 40, doc.page.height - 50, { align: 'center', width: 515 });
}

function table(doc: Doc, cols: { label: string; width: number; align?: 'left' | 'center' | 'right' }[], rows: string[][], opts: { zebra?: boolean } = {}) {
  const x0 = 40;
  const rowH = 20;
  const drawHeader = () => {
    let x = x0;
    doc.save().fillOpacity(0.12).rect(x0, doc.y, cols.reduce((s, c) => s + c.width, 0), rowH).fill(BLUE).restore();
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8.5);
    const y = doc.y + 6;
    for (const c of cols) { doc.text(c.label, x + 4, y, { width: c.width - 8, align: c.align ?? 'left' }); x += c.width; }
    doc.y = y - 6 + rowH;
  };
  drawHeader();
  doc.font('Helvetica').fontSize(8.5).fillColor('black');
  rows.forEach((r, i) => {
    if (doc.y + rowH > doc.page.height - 60) { doc.addPage(); doc.y = 40; drawHeader(); doc.font('Helvetica').fontSize(8.5).fillColor('black'); }
    if (opts.zebra !== false && i % 2 === 1) doc.rect(x0, doc.y, cols.reduce((s, c) => s + c.width, 0), rowH).fill('#f8fafc').fillColor('black');
    let x = x0;
    const y = doc.y + 6;
    r.forEach((cell, j) => { doc.text(cell, x + 4, y, { width: cols[j].width - 8, align: cols[j].align ?? 'left', lineBreak: false, ellipsis: true }); x += cols[j].width; });
    doc.y = y - 6 + rowH;
  });
  doc.moveTo(x0, doc.y).lineTo(x0 + cols.reduce((s, c) => s + c.width, 0), doc.y).strokeColor('#cbd5e1').stroke();
}

// ─── Écriture arabe (bulletins bilingues des Écoles Franco-Arabes et médersas) ───
const require_ = createRequire(import.meta.url);
const AR_FONTS = {
  regular: require_.resolve('@fontsource/noto-naskh-arabic/files/noto-naskh-arabic-arabic-400-normal.woff'),
  bold: require_.resolve('@fontsource/noto-naskh-arabic/files/noto-naskh-arabic-arabic-700-normal.woff'),
};
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
export const isArabic = (s: string | null | undefined) => !!s && ARABIC.test(s);
const arReady = new WeakSet<Doc>();
/**
 * Texte arabe : police Noto Naskh Arabic (ligatures et formes contextuelles par fontkit) et mise en page
 * de droite à gauche (fonction OpenType « rtla »). Les nombres restent dans des cellules séparées.
 */
function arText(doc: Doc, text: string, x: number, y: number, o: { width: number; align?: 'left' | 'right' | 'center'; bold?: boolean; size?: number; color?: string; lineBreak?: boolean }) {
  if (!arReady.has(doc)) { doc.registerFont('AR', AR_FONTS.regular); doc.registerFont('AR-B', AR_FONTS.bold); arReady.add(doc); }
  doc.font(o.bold ? 'AR-B' : 'AR').fontSize(o.size ?? 9.5).fillColor(o.color ?? 'black')
    .text(text, x, y, { width: o.width, align: o.align ?? 'right', features: ['rtla'], lineBreak: o.lineBreak ?? true, ellipsis: o.lineBreak === false });
  doc.font('Helvetica');
}
/** Texte d'une cellule dans la bonne écriture (appréciations saisies en arabe ou en français). */
function anyText(doc: Doc, text: string, x: number, y: number, o: { width: number; align?: 'left' | 'right' | 'center'; size?: number; lineBreak?: boolean }) {
  if (isArabic(text)) arText(doc, text, x, y - 2, { ...o, align: o.align === 'center' ? 'center' : 'right' });
  else doc.font('Helvetica').fontSize(o.size ?? 8.5).fillColor('black').text(text, x, y, { width: o.width, align: o.align ?? 'left', lineBreak: o.lineBreak ?? false, ellipsis: true });
}

/** Libellés arabes usuels des documents scolaires. */
const AR = {
  title: 'كشف النقاط', student: 'التلميذ', matricule: 'رقم التسجيل', className: 'القسم', count: 'عدد التلاميذ', subject: 'المادة', coef: 'المعامل',
  avg: 'المعدل', pts: 'المجموع', classAvg: 'معدل القسم', rank: 'الرتبة', remark: 'الملاحظة', total: 'المجموع العام', results: 'النتائج',
  general: 'المعدل العام', classAverage: 'معدل القسم', attendance: 'المواظبة', absences: 'الغيابات', unjustified: 'غير مبررة', lates: 'التأخرات',
  generalRemark: 'الملاحظة العامة', mainTeacher: 'الأستاذ الرئيسي', head: 'مدير المؤسسة', mention: 'التقدير', year: 'السنة الدراسية',
};
/** Appréciation automatique selon la moyenne (barème ramené sur 20). */
export function mention(avg: number | null, scale: number) {
  if (avg === null) return null;
  const v = (avg / scale) * 20;
  if (v >= 16) return { fr: 'Très bien', ar: 'ممتاز' };
  if (v >= 14) return { fr: 'Bien', ar: 'جيد جدا' };
  if (v >= 12) return { fr: 'Assez bien', ar: 'جيد' };
  if (v >= 10) return { fr: 'Passable', ar: 'مقبول' };
  return { fr: 'Insuffisant', ar: 'ضعيف' };
}
/** Nom arabe d'une période (« 1er trimestre » → « الثلاثي الأول »). */
export function periodAr(name: string) {
  const n = Number((name.match(/\d/) ?? ['1'])[0]);
  const ord = ['', 'الأول', 'الثاني', 'الثالث', 'الرابع'][n] ?? '';
  return /semestre/i.test(name) ? `السداسي ${ord}` : `الثلاثي ${ord}`;
}

export type ReportLang = 'fr' | 'ar' | 'bilingue';
type ReportInput = {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null; nameAr?: string | null };
  yearLabel: string; report: ClassReport; student: StudentReport; showRank: boolean; brand?: DocBranding;
  attendance: { absences: number; unjustified: number; lates: number };
  lang?: ReportLang;
};

export function reportCardPdf(doc: Doc, p: ReportInput) {
  if (p.lang === 'bilingue' || p.lang === 'ar') return reportCardBilingual(doc, p, p.lang);
  const { report: r, student: s } = p;
  header(doc, p.school, 'BULLETIN DE NOTES', `${r.periodName} · ${p.yearLabel}`, p.brand);
  doc.font('Helvetica-Bold').fontSize(11).text(`${s.lastName.toUpperCase()} ${s.firstName}`, 40, doc.y);
  doc.font('Helvetica').fontSize(9).fillColor(GREY)
    .text(`Matricule : ${s.matricule}    Classe : ${r.className}    Effectif : ${r.studentCount}`);
  doc.fillColor('black').moveDown(0.8);

  const cols = [
    { label: 'Matière', width: 150 }, { label: 'Coef.', width: 40, align: 'center' as const },
    { label: 'Moyenne', width: 55, align: 'center' as const }, { label: 'Moy. × coef', width: 60, align: 'center' as const },
    { label: 'Moy. classe', width: 55, align: 'center' as const }, ...(p.showRank ? [{ label: 'Rang', width: 35, align: 'center' as const }] : []),
    { label: 'Appréciation', width: p.showRank ? 120 : 155 },
  ];
  let totalCoef = 0, totalPts = 0;
  const rows = s.subjects.map((sub) => {
    if (sub.average !== null) { totalCoef += sub.coefficient; totalPts += sub.average * sub.coefficient; }
    return [
      sub.subjectName, String(sub.coefficient), fmt(sub.average),
      sub.average === null ? '—' : fmt(sub.average * sub.coefficient), fmt(sub.classAverage),
      ...(p.showRank ? [sub.rank ? String(sub.rank) : '—'] : []), sub.comment ?? '',
    ];
  });
  rows.push(['TOTAL', String(totalCoef), '', fmt(totalPts), '', ...(p.showRank ? [''] : []), '']);
  table(doc, cols, rows);
  doc.moveDown(1);

  const y = doc.y;
  doc.roundedRect(40, y, 250, 80, 6).strokeColor(BLUE).stroke();
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('RÉSULTATS', 52, y + 10);
  doc.font('Helvetica').fontSize(9.5).fillColor('black')
    .text(`Moyenne générale : ${fmt(s.generalAverage)} / ${r.scale}`, 52, y + 28)
    .text(p.showRank && s.rank ? `Rang : ${s.rank}${s.rank === 1 ? 'er' : 'e'} sur ${r.studentCount}` : ' ', 52, y + 43)
    .text(`Moyenne de la classe : ${fmt(r.classAverage)}  (min ${fmt(r.minAverage)} · max ${fmt(r.maxAverage)})`, 52, y + 58, { width: 230 });

  doc.roundedRect(305, y, 250, 80, 6).strokeColor(BLUE).stroke();
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('ASSIDUITÉ', 317, y + 10);
  doc.font('Helvetica').fontSize(9.5).fillColor('black')
    .text(`Absences : ${p.attendance.absences} (dont ${p.attendance.unjustified} non justifiée(s))`, 317, y + 28)
    .text(`Retards : ${p.attendance.lates}`, 317, y + 43);

  doc.y = y + 95;
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('Appréciation générale', 40);
  doc.font('Helvetica').fontSize(9.5).fillColor('black').text(s.generalComment ?? '—', { width: 515 });
  doc.moveDown(2);
  const sy = doc.y;
  doc.fontSize(9).fillColor(GREY).text('Le professeur principal', 40, sy, { width: 170, align: 'center' });
  signatureBlock(doc, 380, sy, p.brand, 'Le chef d’établissement');
  footer(doc, p.brand);
}

/**
 * Bulletin bilingue français / arabe (deux écritures face à face) ou entièrement en arabe (mise en page de droite à gauche).
 * Chaque libellé arabe est un bloc homogène ; les nombres sont toujours dans leur propre cellule, ce qui évite
 * les inversions de l'algorithme bidirectionnel.
 */
function reportCardBilingual(doc: Doc, p: ReportInput, lang: 'ar' | 'bilingue') {
  const { report: r, student: s } = p;
  const bi = lang === 'bilingue';
  const W = 515, X = 40;
  header(doc, p.school, bi ? 'BULLETIN DE NOTES' : ' ', `${r.periodName} · ${p.yearLabel}`, p.brand);
  // Bandeau arabe : nom de l'établissement et intitulé du document
  const y0 = doc.y - 8;
  doc.save().fillOpacity(0.07).roundedRect(X, y0, W, 34, 5).fill(BLUE).restore();
  arText(doc, `${AR.title}   ${periodAr(r.periodName)}`, X + 200, y0 + 6, { width: W - 210, bold: true, size: 13, color: BLUE });
  if (p.school.nameAr) arText(doc, p.school.nameAr, X + 10, y0 + 8, { width: 200, align: 'left', size: 10.5, color: '#334155' });
  else doc.font('Helvetica').fontSize(9).fillColor(GREY).text(p.yearLabel, X + 10, y0 + 12, { width: 190 });
  doc.y = y0 + 44;

  // Identité de l'élève : libellé français | valeur | libellé arabe
  const idY = doc.y;
  const pairs: [string, string, string][] = [
    ['Élève', `${s.lastName.toUpperCase()} ${s.firstName}`, AR.student], ['Matricule', s.matricule, AR.matricule],
    ['Classe', r.className, AR.className], ['Effectif', String(r.studentCount), AR.count],
  ];
  pairs.forEach(([fr, v, ar], i) => {
    const cx = X + (i % 2) * (W / 2 + 5), cy = idY + Math.floor(i / 2) * 18, cw = W / 2 - 5;
    if (bi) doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(fr, cx, cy + 3, { width: 60 });
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('black').text(v, cx + (bi ? 60 : 0), cy + 2, { width: cw - (bi ? 140 : 80), align: bi ? 'left' : 'right', lineBreak: false, ellipsis: true });
    arText(doc, ar, cx + cw - 80, cy, { width: 80, size: 9.5, color: GREY });
  });
  doc.y = idY + 44;

  // Tableau des matières
  type Col = { fr: string; ar: string; width: number; align: 'left' | 'center' | 'right'; arabic?: boolean };
  let cols: Col[] = [
    ...(bi ? [{ fr: 'Matière', ar: '', width: 104, align: 'left' as const }] : []),
    { fr: 'Coef.', ar: AR.coef, width: 38, align: 'center' }, { fr: 'Moyenne', ar: AR.avg, width: 48, align: 'center' },
    { fr: 'Moy. × coef', ar: AR.pts, width: 52, align: 'center' }, { fr: 'Moy. classe', ar: AR.classAvg, width: 50, align: 'center' },
    ...(p.showRank ? [{ fr: 'Rang', ar: AR.rank, width: 36, align: 'center' as const }] : []),
    { fr: 'Appréciation', ar: AR.remark, width: 0, align: 'left' as const },
    { fr: bi ? '' : 'Matière', ar: AR.subject, width: bi ? 112 : 150, align: 'right', arabic: true },
  ];
  cols.find((c) => c.width === 0)!.width = W - cols.reduce((t, c) => t + c.width, 0);
  if (!bi) cols = cols.reverse(); // arabe seul : lecture de droite à gauche
  const headH = bi ? 30 : 22, rowH = 22;
  const drawHead = () => {
    const hy = doc.y;
    doc.save().fillOpacity(0.12).rect(X, hy, W, headH).fill(BLUE).restore();
    let x = X;
    for (const c of cols) {
      if (bi && c.fr) doc.font('Helvetica-Bold').fontSize(8).fillColor(BLUE).text(c.fr, x + 3, hy + 4, { width: c.width - 6, align: c.align === 'right' ? 'left' : c.align });
      if (c.ar) arText(doc, c.ar, x + 3, bi ? hy + (c.fr ? 13 : 7) : hy + 3, { width: c.width - 6, align: c.align === 'left' && bi ? 'right' : c.align === 'center' ? 'center' : 'right', bold: true, size: 8.5, color: BLUE });
      x += c.width;
    }
    doc.y = hy + headH;
  };
  drawHead();
  let totalCoef = 0, totalPts = 0;
  s.subjects.forEach((sub, i) => {
    if (doc.y + rowH > doc.page.height - 70) { doc.addPage(); doc.y = 40; drawHead(); }
    if (sub.average !== null) { totalCoef += sub.coefficient; totalPts += sub.average * sub.coefficient; }
    const ry = doc.y;
    if (i % 2 === 1) doc.rect(X, ry, W, rowH).fill('#f8fafc');
    const values: Record<string, string> = {
      Matière: sub.subjectName, 'Coef.': String(sub.coefficient), Moyenne: fmt(sub.average), 'Moy. × coef': sub.average === null ? '—' : fmt(sub.average * sub.coefficient),
      'Moy. classe': fmt(sub.classAverage), Rang: sub.rank ? String(sub.rank) : '—', Appréciation: sub.comment ?? '',
    };
    let x = X;
    for (const c of cols) {
      const ty = ry + 7;
      if (c.arabic) {
        const name = sub.subjectNameAr || (bi ? '' : sub.subjectName);
        if (isArabic(name)) arText(doc, name, x + 3, ry + 3, { width: c.width - 6, size: 9.5, lineBreak: false });
        else doc.font('Helvetica').fontSize(8.5).fillColor('black').text(name, x + 3, ty, { width: c.width - 6, align: 'right', lineBreak: false, ellipsis: true });
      } else if (c.fr === 'Matière') {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('black').text(values.Matière, x + 3, ty, { width: c.width - 6, lineBreak: false, ellipsis: true });
      } else if (c.fr === 'Appréciation') {
        anyText(doc, values.Appréciation, x + 3, ty, { width: c.width - 6, align: bi ? 'left' : 'right', size: 8 });
      } else {
        const v = values[c.fr];
        const weak = c.fr === 'Moyenne' && sub.average !== null && sub.average < r.scale / 2;
        doc.font(c.fr === 'Moyenne' ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(weak ? '#b91c1c' : 'black').text(v, x + 3, ty, { width: c.width - 6, align: 'center' });
      }
      x += c.width;
    }
    doc.y = ry + rowH;
  });
  // Ligne de total
  const ty = doc.y;
  doc.save().fillOpacity(0.06).rect(X, ty, W, rowH).fill(BLUE).restore();
  let x = X;
  for (const c of cols) {
    if (c.fr === 'Coef.') doc.font('Helvetica-Bold').fontSize(8.5).fillColor('black').text(String(totalCoef), x + 3, ty + 7, { width: c.width - 6, align: 'center' });
    if (c.fr === 'Moy. × coef') doc.font('Helvetica-Bold').fontSize(8.5).fillColor('black').text(fmt(totalPts), x + 3, ty + 7, { width: c.width - 6, align: 'center' });
    if (c.fr === 'Matière' && !c.arabic) doc.font('Helvetica-Bold').fontSize(8.5).text('TOTAL', x + 3, ty + 7, { width: c.width - 6 });
    if (c.arabic) arText(doc, AR.total, x + 3, ty + 3, { width: c.width - 6, bold: true, size: 9 });
    x += c.width;
  }
  doc.y = ty + rowH;
  doc.moveTo(X, doc.y).lineTo(X + W, doc.y).strokeColor('#cbd5e1').stroke();
  doc.y += 12;

  // Encadrés « Résultats » et « Assiduité » : français | valeur | arabe
  if (doc.y + 190 > doc.page.height - 50) { doc.addPage(); doc.y = 40; }
  const by = doc.y, bw = 250, bh = 96;
  const m = mention(s.generalAverage, r.scale);
  const box = (bx: number, fr: string, ar: string, lines: [string, string, string][]) => {
    doc.roundedRect(bx, by, bw, bh, 6).strokeColor(BLUE).lineWidth(1).stroke();
    if (bi) doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BLUE).text(fr, bx + 10, by + 8, { width: 120 });
    arText(doc, ar, bx + 110, by + 4, { width: bw - 120, bold: true, size: 10.5, color: BLUE });
    lines.forEach(([lf, v, la], i) => {
      const ly = by + 28 + i * 16;
      if (bi) doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(lf, bx + 10, ly + 2, { width: 95, lineBreak: false, ellipsis: true });
      doc.font('Helvetica-Bold').fontSize(9).fillColor('black').text(v, bx + (bi ? 105 : 10), ly + 2, { width: bi ? 60 : 120, align: bi ? 'center' : 'left' });
      if (isArabic(la)) arText(doc, la, bx + bw - 95, ly - 1, { width: 85, size: 9, color: GREY });
    });
  };
  box(X, 'RÉSULTATS', AR.results, [
    ['Moyenne générale', `${fmt(s.generalAverage)} / ${r.scale}`, AR.general],
    ...(p.showRank && s.rank ? [['Rang', `${s.rank} / ${r.studentCount}`, AR.rank] as [string, string, string]] : []),
    ['Moyenne de la classe', fmt(r.classAverage), AR.classAverage],
    ...(m ? [['Mention', bi ? m.fr : '', `${AR.mention} ${m.ar}`] as [string, string, string]] : []),
  ]);
  box(X + W - bw, 'ASSIDUITÉ', AR.attendance, [
    ['Absences', String(p.attendance.absences), AR.absences],
    ['dont non justifiées', String(p.attendance.unjustified), AR.unjustified],
    ['Retards', String(p.attendance.lates), AR.lates],
  ]);
  doc.y = by + bh + 14;

  // Appréciation générale (français ou arabe selon la saisie)
  const gy = doc.y;
  if (bi) doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('Appréciation générale', X, gy);
  arText(doc, AR.generalRemark, X + W - 200, gy - 3, { width: 200, bold: true, size: 10.5, color: BLUE });
  const comment = s.generalComment ?? '—';
  if (isArabic(comment)) arText(doc, comment, X, gy + 18, { width: W, size: 10.5 });
  else doc.font('Helvetica').fontSize(9.5).fillColor('black').text(comment, X, gy + 18, { width: W });
  doc.moveDown(2);

  const sy = Math.min(doc.y + 16, doc.page.height - 170);
  // Intitulés arabes au-dessus des intitulés français (la signature et le cachet occupent l'espace en dessous)
  arText(doc, AR.mainTeacher, X, sy - 16, { width: 170, align: 'center', size: 9.5, color: GREY });
  if (bi) doc.font('Helvetica').fontSize(9).fillColor(GREY).text('Le professeur principal', X, sy, { width: 170, align: 'center' });
  arText(doc, AR.head, 380, sy - 16, { width: 170, align: 'center', size: 9.5, color: GREY });
  signatureBlock(doc, 380, sy, bi ? p.brand : { ...p.brand!, signatoryTitle: ' ' } as DocBranding, bi ? 'Le chef d’établissement' : ' ');
  footer(doc, p.brand);
}

export function receiptPdf(doc: Doc, p: {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null };
  receiptNumber: string; paidAt: Date; studentName: string; matricule: string; className: string;
  label: string; amount: number; method: string; reference: string | null; currency: string; balance: number; brand?: DocBranding;
}) {
  header(doc, p.school, 'REÇU DE PAIEMENT', `N° ${p.receiptNumber}`, p.brand);
  const line = (k: string, v: string) => {
    doc.font('Helvetica').fontSize(10).fillColor(GREY).text(k, 40, doc.y, { continued: true, width: 515 })
      .fillColor('black').font('Helvetica-Bold').text(`  ${v}`);
    doc.moveDown(0.4);
  };
  line('Date :', p.paidAt.toLocaleDateString('fr-FR'));
  line('Élève :', `${p.studentName} (matricule ${p.matricule})`);
  line('Classe :', p.className);
  line('Objet :', p.label);
  line('Mode de paiement :', p.method + (p.reference ? ` — réf. ${p.reference}` : ''));
  doc.moveDown(0.6);
  const y = doc.y;
  doc.save().fillOpacity(0.08).roundedRect(40, y, 515, 50, 6).fill(BLUE).restore();
  doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(18).text(`Montant reçu : ${money(p.amount, p.currency)}`, 40, y + 16, { width: 515, align: 'center' });
  doc.fillColor('black').font('Helvetica').fontSize(10).text(`Reste à payer pour l’année : ${money(Math.max(p.balance, 0), p.currency)}`, 40, y + 64, { width: 515, align: 'center' });
  doc.moveDown(3);
  signatureBlock(doc, 380, doc.y, p.brand, 'Cachet et signature de l’établissement');
  footer(doc, p.brand);
}

export function timetablePdf(doc: Doc, p: {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null };
  className: string; brand?: DocBranding; slots: { dayOfWeek: number; startTime: string; endTime: string; subject: string; teacher: string | null; room: string | null; color: string }[];
}) {
  header(doc, p.school, 'EMPLOI DU TEMPS', p.className, p.brand);
  const days = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
  const times = [...new Set(p.slots.flatMap((s) => [s.startTime]))].sort();
  const colW = 515 / (days.length + 1);
  const x0 = 40;
  let y = doc.y;
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(BLUE);
  days.forEach((d, i) => doc.text(d, x0 + colW * (i + 1), y, { width: colW, align: 'center' }));
  y += 16;
  for (const t of times) {
    const rowSlots = p.slots.filter((s) => s.startTime === t);
    const end = rowSlots[0]?.endTime ?? '';
    doc.font('Helvetica-Bold').fontSize(8).fillColor(GREY).text(`${t}\n${end}`, x0, y + 8, { width: colW - 4, align: 'center' });
    for (let d = 1; d <= 6; d++) {
      const s = rowSlots.find((x) => x.dayOfWeek === d);
      const x = x0 + colW * d;
      doc.save().fillOpacity(s ? 0.15 : 1).rect(x + 1, y + 1, colW - 2, 46).fill(s ? s.color : '#f8fafc').restore();
      if (s) {
        doc.fillColor('black').font('Helvetica-Bold').fontSize(8).text(s.subject, x + 3, y + 6, { width: colW - 6, align: 'center' });
        doc.font('Helvetica').fontSize(7).fillColor(GREY).text([s.teacher, s.room].filter(Boolean).join(' · '), x + 3, y + 22, { width: colW - 6, align: 'center' });
      }
    }
    y += 48;
    if (y > doc.page.height - 80) { doc.addPage(); y = 40; }
  }
}

/** Lettre de demande d'enregistrement d'un nom d'expéditeur SMS, à signer et transmettre au fournisseur SMS. */
export function senderLetterPdf(doc: Doc, p: {
  sender: string; organisation: string; address: string | null; city: string | null; phone: string | null; email: string | null;
  signatoryName: string; signatoryTitle: string; productName: string;
}) {
  const ink = '#0f172a';
  doc.font('Helvetica-Bold').fontSize(12).fillColor(ink).text(p.organisation, 50, 50);
  doc.font('Helvetica').fontSize(9.5).fillColor(GREY).text([p.address, p.city].filter(Boolean).join(' — ') || '—').text([p.phone, p.email].filter(Boolean).join(' · ') || '');
  doc.fillColor(ink).fontSize(10).text(`${p.city ?? 'Bamako'}, le ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`, 300, 120, { width: 245, align: 'right' });
  doc.text('À l’attention du service d’enregistrement\ndes noms d’expéditeur SMS (Sender ID)', 300, 145, { width: 245, align: 'right' });
  doc.font('Helvetica-Bold').fontSize(11).text(`Objet : demande d’enregistrement du nom d’expéditeur « ${p.sender} »`, 50, 215, { width: 495 });
  doc.font('Helvetica').fontSize(10.5).moveDown(1.2).text('Madame, Monsieur,', { width: 495 }).moveDown(0.6)
    .text(`Nous sollicitons l’enregistrement, auprès des opérateurs de téléphonie mobile du Mali, du nom d’expéditeur alphanumérique « ${p.sender} » pour les messages adressés par ${p.organisation} aux parents de ses élèves, au moyen de la plateforme scolaire ${p.productName}.`, { width: 495, align: 'justify' })
    .moveDown(0.6)
    .text('Ces messages sont exclusivement informatifs et liés à la scolarité : notes publiées, absences et retards, rappels et reçus de paiement des frais, annonces de l’établissement. Ils sont envoyés uniquement aux parents et tuteurs inscrits par l’établissement, qui peuvent choisir de ne plus les recevoir depuis leur espace. Aucun message publicitaire ne sera émis sous ce nom.', { width: 495, align: 'justify' })
    .moveDown(1);
  const rows: [string, string][] = [
    ['Nom d’expéditeur demandé', p.sender],
    ['Titulaire', p.organisation],
    ['Adresse', [p.address, p.city].filter(Boolean).join(', ') || '—'],
    ['Contact', [p.phone, p.email].filter(Boolean).join(' · ') || '—'],
    ['Nature des messages', 'Informations scolaires (transactionnel)'],
    ['Exemple', `Nouvelle note — Awa : Mathématiques 16/20. ${p.sender}`],
  ];
  let y = doc.y;
  for (const [k, v] of rows) {
    doc.rect(50, y, 495, 24).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(GREY).text(k, 58, y + 7, { width: 160 });
    doc.font('Helvetica').fillColor(ink).text(v, 220, y + 7, { width: 318, height: 12, ellipsis: true });
    y += 24;
  }
  doc.y = y + 18;
  doc.font('Helvetica').fontSize(10.5).fillColor(ink).text('Vous trouverez ci-joint les pièces justificatives demandées (autorisation d’ouverture ou agrément de l’établissement, pièce d’identité du signataire). Nous restons à votre disposition pour tout complément.', 50, doc.y, { width: 495, align: 'justify' })
    .moveDown(0.6).text('Veuillez agréer, Madame, Monsieur, l’expression de nos salutations distinguées.', { width: 495 });
  const sy = doc.y + 30;
  doc.fontSize(10).text(p.signatoryTitle || 'Le chef d’établissement', 330, sy, { width: 215, align: 'center' });
  doc.font('Helvetica-Bold').text(p.signatoryName || '', 330, sy + 60, { width: 215, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor(GREY).text('Signature et cachet', 330, sy + 75, { width: 215, align: 'center' });
}
