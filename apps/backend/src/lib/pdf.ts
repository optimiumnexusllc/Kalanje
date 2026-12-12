import PDFDocument from 'pdfkit';
import type { Response } from 'express';
import type { StudentReport, ClassReport } from './grades.js';

type Doc = PDFKit.PDFDocument;
const BLUE = '#1e3a8a';
const GREY = '#6b7280';
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(2).replace('.', ','));
export const money = (n: number, cur = 'FCFA') => `${n.toLocaleString('fr-FR').replace(/ | /g, ' ')} ${cur}`;

export function sendPdf(res: Response, filename: string, build: (doc: Doc) => void) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: filename, Producer: 'Kalanje' } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  doc.pipe(res);
  build(doc);
  doc.end();
}

function header(doc: Doc, school: { name: string; city?: string | null; phone?: string | null; motto?: string | null }, title: string, subtitle?: string) {
  doc.rect(0, 0, doc.page.width, 90).fill(BLUE);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(16).text(school.name.toUpperCase(), 40, 22, { width: 330 });
  doc.font('Helvetica').fontSize(9).text([school.city, school.phone].filter(Boolean).join(' · '), 40, 44, { width: 330 });
  if (school.motto) doc.text(school.motto, 40, 58, { width: 330, oblique: true });
  doc.font('Helvetica-Bold').fontSize(14).text(title, 330, 26, { width: 225, align: 'right' });
  if (subtitle) doc.font('Helvetica').fontSize(10).text(subtitle, 330, 46, { width: 225, align: 'right' });
  doc.fillColor('black').moveDown(0);
  doc.y = 110;
}

function table(doc: Doc, cols: { label: string; width: number; align?: 'left' | 'center' | 'right' }[], rows: string[][], opts: { zebra?: boolean } = {}) {
  const x0 = 40;
  const rowH = 20;
  const drawHeader = () => {
    let x = x0;
    doc.rect(x0, doc.y, cols.reduce((s, c) => s + c.width, 0), rowH).fill('#e0e7ff');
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

export function reportCardPdf(doc: Doc, p: {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null };
  yearLabel: string; report: ClassReport; student: StudentReport; showRank: boolean;
  attendance: { absences: number; unjustified: number; lates: number };
}) {
  const { report: r, student: s } = p;
  header(doc, p.school, 'BULLETIN DE NOTES', `${r.periodName} · ${p.yearLabel}`);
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
  doc.roundedRect(40, y, 250, 80, 6).strokeColor('#c7d2fe').stroke();
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('RÉSULTATS', 52, y + 10);
  doc.font('Helvetica').fontSize(9.5).fillColor('black')
    .text(`Moyenne générale : ${fmt(s.generalAverage)} / ${r.scale}`, 52, y + 28)
    .text(p.showRank && s.rank ? `Rang : ${s.rank}${s.rank === 1 ? 'er' : 'e'} sur ${r.studentCount}` : ' ', 52, y + 43)
    .text(`Moyenne de la classe : ${fmt(r.classAverage)}  (min ${fmt(r.minAverage)} · max ${fmt(r.maxAverage)})`, 52, y + 58, { width: 230 });

  doc.roundedRect(305, y, 250, 80, 6).strokeColor('#c7d2fe').stroke();
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('ASSIDUITÉ', 317, y + 10);
  doc.font('Helvetica').fontSize(9.5).fillColor('black')
    .text(`Absences : ${p.attendance.absences} (dont ${p.attendance.unjustified} non justifiée(s))`, 317, y + 28)
    .text(`Retards : ${p.attendance.lates}`, 317, y + 43);

  doc.y = y + 95;
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BLUE).text('Appréciation générale', 40);
  doc.font('Helvetica').fontSize(9.5).fillColor('black').text(s.generalComment ?? '—', { width: 515 });
  doc.moveDown(2);
  const sy = doc.y;
  doc.fontSize(9).fillColor(GREY).text('Le professeur principal', 60, sy).text('Le chef d’établissement', 380, sy);
  doc.fontSize(7.5).text(`Document généré par Kalanje le ${new Date().toLocaleDateString('fr-FR')}`, 40, doc.page.height - 50, { align: 'center', width: 515 });
}

export function receiptPdf(doc: Doc, p: {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null };
  receiptNumber: string; paidAt: Date; studentName: string; matricule: string; className: string;
  label: string; amount: number; method: string; reference: string | null; currency: string; balance: number;
}) {
  header(doc, p.school, 'REÇU DE PAIEMENT', `N° ${p.receiptNumber}`);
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
  doc.roundedRect(40, y, 515, 50, 6).fill('#eef2ff');
  doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(18).text(`Montant reçu : ${money(p.amount, p.currency)}`, 40, y + 16, { width: 515, align: 'center' });
  doc.fillColor('black').font('Helvetica').fontSize(10).text(`Reste à payer pour l’année : ${money(Math.max(p.balance, 0), p.currency)}`, 40, y + 64, { width: 515, align: 'center' });
  doc.moveDown(3);
  doc.fontSize(9).fillColor(GREY).text('Cachet et signature de l’établissement', 360);
}

export function timetablePdf(doc: Doc, p: {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null };
  className: string; slots: { dayOfWeek: number; startTime: string; endTime: string; subject: string; teacher: string | null; room: string | null; color: string }[];
}) {
  header(doc, p.school, 'EMPLOI DU TEMPS', p.className);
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
