import PDFDocument from 'pdfkit';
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

export function reportCardPdf(doc: Doc, p: {
  school: { name: string; city?: string | null; phone?: string | null; motto?: string | null };
  yearLabel: string; report: ClassReport; student: StudentReport; showRank: boolean; brand?: DocBranding;
  attendance: { absences: number; unjustified: number; lates: number };
}) {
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
