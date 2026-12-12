/**
 * Données de démonstration : 2 établissements de Bamako, enseignants, classes, élèves,
 * un parent ayant 3 enfants dans 2 écoles, notes, devoirs, absences, frais, messages.
 * ATTENTION : vide toutes les tables avant insertion (usage développement / démo uniquement).
 */
import { sql } from 'drizzle-orm';
import { adminDb as db, adminPool as pool, appPool, schema as S } from './index.js';
import { settingsFor } from '../lib/tenantTemplates.js';
import { provisionSchool } from '../lib/provision.js';
import { runMigrations } from './migrate.js';
import { hashPassword } from '../lib/tokens.js';

let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (base: Date, n: number) => { const d = new Date(base); d.setDate(d.getDate() + n); return d; };
const today = new Date();

const FIRST_M = ['Moussa', 'Amadou', 'Ibrahim', 'Seydou', 'Oumar', 'Boubacar', 'Mamadou', 'Adama', 'Souleymane', 'Lassana', 'Bakary', 'Cheick', 'Modibo', 'Yacouba'];
const FIRST_F = ['Aminata', 'Fatoumata', 'Mariam', 'Kadiatou', 'Awa', 'Oumou', 'Hawa', 'Assitan', 'Djeneba', 'Rokia', 'Salimata', 'Nana', 'Bintou', 'Korotoumou'];
const LAST = ['TRAORÉ', 'COULIBALY', 'DIARRA', 'KEÏTA', 'SANGARÉ', 'DIALLO', 'TOURÉ', 'KONÉ', 'CISSÉ', 'SIDIBÉ', 'DEMBÉLÉ', 'MAÏGA', 'SAMAKÉ', 'BALLO'];

export async function seedDatabase(opts: { quiet?: boolean } = {}) {
  const log = (m: string) => !opts.quiet && console.log(m);
  seed = 42;
  const { rows: tables } = await pool.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public'");
  await db.execute(sql.raw(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`));

  const pw = {
    admin: await hashPassword('Admin@2026'), dir: await hashPassword('Direction@2026'),
    prof: await hashPassword('Prof@2026'), parent: await hashPassword('Parent@2026'),
  };

  // ─── Plateforme ──────────────────────────────────────────────
  await db.insert(S.users).values({ role: 'SUPER_ADMIN', firstName: 'Admin', lastName: 'KALANJE', email: 'admin@kalanje.com', passwordHash: pw.admin, mustChangePassword: false });

  const [schoolA, schoolB] = await db.insert(S.schools).values([
    { name: 'Lycée Privé L’Excellence', code: 'LPE', slug: 'lycee-excellence', type: 'COMPLEXE' as const, settings: settingsFor('COMPLEXE', '#0f5132'), city: 'Bamako — ACI 2000', address: 'Rue 400, ACI 2000', phone: '+223 20 22 33 44', email: 'contact@lycee-excellence.ml', motto: 'Travail · Rigueur · Réussite' },
    { name: 'École Fondamentale Les Étoiles', code: 'CSE', slug: 'les-etoiles', type: 'FONDAMENTAL' as const, settings: settingsFor('FONDAMENTAL', '#1d4ed8'), city: 'Bamako — Kalaban Coura', address: 'Kalaban Coura, près du marché', phone: '+223 20 28 11 22', email: 'info@cs-etoiles.ml', motto: 'Former pour briller' },
  ]).returning();

  const ctx: Record<string, { school: typeof schoolA; year: typeof S.academicYears.$inferSelect; periods: (typeof S.periods.$inferSelect)[]; prevYear?: typeof S.academicYears.$inferSelect; prevPeriods?: (typeof S.periods.$inferSelect)[] }> = {};

  for (const school of [schoolA, schoolB]) {
    const [prevYear, year] = await db.insert(S.academicYears).values([
      { schoolId: school.id, label: '2025-2026', startDate: '2025-10-01', endDate: '2026-06-30', isCurrent: false },
      { schoolId: school.id, label: '2026-2027', startDate: '2026-10-01', endDate: '2027-06-30', isCurrent: true },
    ]).returning();
    const mk = (yearId: string, y: number) => [
      { schoolId: school.id, yearId, name: 'Trimestre 1', position: 1, startDate: `${y}-10-01`, endDate: `${y}-12-20` },
      { schoolId: school.id, yearId, name: 'Trimestre 2', position: 2, startDate: `${y + 1}-01-05`, endDate: `${y + 1}-03-28` },
      { schoolId: school.id, yearId, name: 'Trimestre 3', position: 3, startDate: `${y + 1}-04-06`, endDate: `${y + 1}-06-30` },
    ];
    const prevPeriods = await db.insert(S.periods).values(mk(prevYear.id, 2025).map((p) => ({ ...p, isClosed: true }))).returning();
    const periods = await db.insert(S.periods).values(mk(year.id, 2026)).returning();
    ctx[school.id] = { school, year, periods, prevYear, prevPeriods };
  }

  // ─── Administration & enseignants ────────────────────────────
  await db.insert(S.users).values([
    { schoolId: schoolA.id, role: 'SCHOOL_ADMIN', firstName: 'Mariam', lastName: 'KONÉ', email: 'direction@lycee-excellence.ml', phone: '+22320223344', passwordHash: pw.dir, mustChangePassword: false },
    { schoolId: schoolB.id, role: 'SCHOOL_ADMIN', firstName: 'Ousmane', lastName: 'DIABATÉ', email: 'direction@cs-etoiles.ml', passwordHash: pw.dir, mustChangePassword: false },
  ]);

  const subjectDefs = [
    ['Mathématiques', 'MATH', '#2563eb', 4], ['Français', 'FR', '#dc2626', 4], ['Anglais', 'ANG', '#7c3aed', 2],
    ['Physique-Chimie', 'PC', '#0891b2', 3], ['Sciences de la Vie et de la Terre', 'SVT', '#16a34a', 2],
    ['Histoire-Géographie', 'HG', '#ca8a04', 2], ['Éducation Civique et Morale', 'ECM', '#db2777', 1], ['Éducation Physique et Sportive', 'EPS', '#ea580c', 1],
  ] as const;

  const teacherNames: [string, string, string][] = [
    ['Abdoulaye', 'SANGARÉ', 'MATH'], ['Aïssata', 'TOURÉ', 'FR'], ['John', 'MENSAH', 'ANG'], ['Drissa', 'COULIBALY', 'PC'],
    ['Fanta', 'DIARRA', 'SVT'], ['Hamidou', 'MAÏGA', 'HG'], ['Kadidia', 'CISSÉ', 'ECM'], ['Sékou', 'BALLO', 'EPS'],
  ];

  const classDefsBySchool: Record<string, [string, string][]> = {
    [schoolA.id]: [['6e A', '6e'], ['6e B', '6e'], ['8e A', '8e'], ['10e Sciences', '10e']],
    [schoolB.id]: [['7e A', '7e'], ['9e A', '9e']],
  };

  const classMap: Record<string, { cls: typeof S.classes.$inferSelect; cs: (typeof S.classSubjects.$inferSelect & { code: string })[] }> = {};
  const prevClassMap: typeof classMap = {};
  const teacherPhones: string[] = [];

  for (const school of [schoolA, schoolB]) {
    const c = ctx[school.id];
    const subs = await db.insert(S.subjects).values(subjectDefs.map(([name, code, color]) => ({ schoolId: school.id, name, code, color }))).returning();
    const teachers = await db.insert(S.users).values(teacherNames.map(([f, l], i) => {
      const phone = `+223${school.code === 'LPE' ? '70' : '71'}0000${String(i + 1).padStart(2, '0')}`;
      teacherPhones.push(phone);
      return { schoolId: school.id, role: 'TEACHER' as const, firstName: f, lastName: l, phone, email: `${f.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}.${school.code.toLowerCase()}@kalanje.com`, passwordHash: pw.prof, mustChangePassword: false };
    })).returning();
    const teacherFor = (code: string) => teachers[teacherNames.findIndex((t) => t[2] === code)];

    for (const [yearKey, yearRow] of [['cur', c.year], ['prev', c.prevYear!]] as const) {
      const prevName = (n: string) => n.replace(/^(\d+)e/, (_, d: string) => `${Number(d) - 1}e`);
      for (const [i, [origName, origLevel]] of classDefsBySchool[school.id].entries()) {
        const name = yearKey === 'cur' ? origName : prevName(origName);
        const level = yearKey === 'cur' ? origLevel : prevName(origLevel);
        const [cls] = await db.insert(S.classes).values({ schoolId: school.id, yearId: yearRow.id, name, level, room: `Salle ${i + 1}`, mainTeacherId: teachers[i % teachers.length].id }).returning();
        const cs = await db.insert(S.classSubjects).values(subs.map((s) => {
          const def = subjectDefs.find((d) => d[1] === s.code)!;
          const coef = level === '10e' && ['MATH', 'PC'].includes(s.code) ? def[3] + 1 : def[3];
          return { classId: cls.id, subjectId: s.id, teacherId: teacherFor(s.code).id, coefficient: coef };
        })).returning();
        const entry = { cls, cs: cs.map((x) => ({ ...x, code: subs.find((s) => s.id === x.subjectId)!.code })) };
        (yearKey === 'cur' ? classMap : prevClassMap)[`${school.code}:${origName}`] = entry;
      }
    }

    // Emploi du temps (année en cours)
    const hours = [['07:30', '09:30'], ['09:45', '11:45'], ['15:00', '17:00']];
    for (const [key, { cls, cs }] of Object.entries(classMap)) {
      if (!key.startsWith(school.code)) continue;
      const slots: (typeof S.timetableSlots.$inferInsert)[] = [];
      let k = 0;
      for (let day = 1; day <= 6; day++) {
        for (const [h, [st, en]] of hours.entries()) {
          if (day === 6 && h > 0) continue;
          if (day === 3 && h === 2) continue;
          const sub = cs[(k++ + day) % cs.length];
          slots.push({ classId: cls.id, classSubjectId: sub.id, dayOfWeek: day, startTime: st, endTime: en, room: cls.room });
        }
      }
      await db.insert(S.timetableSlots).values(slots);
    }
  }

  // ─── Élèves & parents ────────────────────────────────────────
  const parentsByPhone = new Map<string, typeof S.users.$inferSelect>();
  const mkParent = async (first: string, last: string, phone: string, schoolId: string, demo = false) => {
    if (parentsByPhone.has(phone)) return parentsByPhone.get(phone)!;
    const [p] = await db.insert(S.users).values({ schoolId, role: 'PARENT', firstName: first, lastName: last, phone,
      email: demo ? 'parent.demo@kalanje.com' : null, passwordHash: pw.parent, mustChangePassword: !demo, lastLoginAt: demo || rand() > 0.35 ? new Date() : null }).returning();
    parentsByPhone.set(phone, p);
    return p;
  };

  // Famille de démonstration : M. Seydou TRAORÉ — 3 enfants, 2 établissements
  const demoParent = await mkParent('Seydou', 'TRAORÉ', '+22376123456', schoolA.id, true);
  const demoMother = await mkParent('Aminata', 'DIALLO', '+22366123456', schoolA.id);
  const demoKids = [
    { first: 'Awa', gender: 'F', cls: 'LPE:6e A', birth: '2014-03-12' },
    { first: 'Moussa', gender: 'M', cls: 'LPE:10e Sciences', birth: '2010-07-25' },
    { first: 'Fatoumata', gender: 'F', cls: 'CSE:7e A', birth: '2013-01-08' },
  ];

  const allStudents: { st: typeof S.students.$inferSelect; key: string }[] = [];
  let mat = 1;
  for (const [key, { cls }] of Object.entries(classMap)) {
    const n = 14 + Math.floor(rand() * 6);
    const code = key.split(':')[0];
    for (let i = 0; i < n; i++) {
      const demo = demoKids.find((d) => d.cls === key && i === 0);
      const gender = demo?.gender ?? (rand() > 0.5 ? 'F' : 'M');
      const first = demo?.first ?? pick(gender === 'F' ? FIRST_F : FIRST_M);
      const last = demo ? 'TRAORÉ' : pick(LAST);
      const age = Number(cls.level.replace(/\D/g, '')) + 6;
      const [st] = await db.insert(S.students).values({
        schoolId: cls.schoolId, matricule: `${code}${2026}${String(mat++).padStart(4, '0')}`, firstName: first, lastName: last, gender,
        birthDate: demo?.birth ?? `${2026 - age}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`,
        classId: cls.id,
      }).returning();
      allStudents.push({ st, key });
      if (demo) {
        await db.insert(S.guardianships).values([
          { parentId: demoParent.id, studentId: st.id, relationship: 'PERE', isPrimary: true },
          { parentId: demoMother.id, studentId: st.id, relationship: 'MERE' },
        ]);
      } else {
        const p = await mkParent(pick(FIRST_M), last, `+2237${String(Math.floor(1000000 + rand() * 8999999))}`, cls.schoolId);
        await db.insert(S.guardianships).values({ parentId: p.id, studentId: st.id, relationship: pick(['PERE', 'MERE', 'TUTEUR'] as const), isPrimary: true });
      }
    }
  }

  // ─── Évaluations & notes ─────────────────────────────────────
  const level = new Map(allStudents.map(({ st }) => [st.id, 8 + rand() * 9])); // niveau de chaque élève
  const scoreFor = (sid: string, max: number) => {
    const s = Math.min(20, Math.max(2, level.get(sid)! + (rand() - 0.5) * 6));
    return Math.round((s / 20) * max * 4) / 4;
  };
  const insertAssessments = async (entry: (typeof classMap)[string], periodsList: (typeof S.periods.$inferSelect)[], roster: string[], allPublished: boolean, teacherOf: (cs: string) => string | null) => {
    for (const period of periodsList) {
      if (period.startDate > iso(today)) continue;
      for (const cs of entry.cs) {
        const defs = [
          { title: 'Interrogation écrite n°1', type: 'INTERROGATION' as const, max: 10, weight: 1, d: 14 },
          { title: 'Devoir surveillé n°1', type: 'DEVOIR' as const, max: 20, weight: 2, d: 30 },
          { title: 'Interrogation écrite n°2', type: 'INTERROGATION' as const, max: 20, weight: 1, d: 45 },
          { title: 'Composition', type: 'COMPOSITION' as const, max: 20, weight: 3, d: 62 },
        ];
        for (const [i, d] of defs.entries()) {
          const date = addDays(new Date(period.startDate), d.d);
          if (date > today) continue;
          const draft = !allPublished && i === defs.length - 1 && cs.code === 'MATH';
          const [a] = await db.insert(S.assessments).values({
            classSubjectId: cs.id, periodId: period.id, title: d.title, type: d.type, date: iso(date), maxScore: d.max, weight: d.weight,
            status: draft ? 'DRAFT' : 'PUBLISHED', publishedAt: draft ? null : addDays(date, 3), createdBy: teacherOf(cs.id),
          }).returning();
          await db.insert(S.grades).values(roster.map((sid) => {
            const absent = rand() < 0.03;
            return { assessmentId: a.id, studentId: sid, absent, score: absent ? null : scoreFor(sid, d.max) };
          }));
        }
      }
    }
  };

  for (const [key, entry] of Object.entries(classMap)) {
    const c = ctx[entry.cls.schoolId];
    const roster = allStudents.filter((s) => s.key === key).map((s) => s.st.id);
    await insertAssessments(entry, c.periods, roster, false, (id) => entry.cs.find((x) => x.id === id)?.teacherId ?? null);
    // Appréciations générales (T1)
    const comments = ['Bon trimestre, continuez ainsi.', 'Résultats satisfaisants, des efforts à poursuivre en mathématiques.', 'Travail sérieux et régulier. Félicitations.', 'Trimestre moyen : plus de rigueur est attendue.', 'Élève agréable, peut mieux faire.'];
    await db.insert(S.reportComments).values(roster.map((sid) => ({ studentId: sid, periodId: c.periods[0].id, classSubjectId: null, comment: pick(comments), authorId: entry.cls.mainTeacherId })));
  }

  // Historique : année précédente pour les élèves de la famille de démonstration (ex-classe inférieure)
  for (const kid of allStudents.filter((s) => s.st.lastName === 'TRAORÉ' && demoKids.some((d) => d.first === s.st.firstName && d.cls === s.key))) {
    const prev = prevClassMap[kid.key];
    if (!prev) continue;
    await insertAssessments(prev, ctx[kid.st.schoolId].prevPeriods!, [kid.st.id], true, () => null);
  }

  // ─── Devoirs & ressources ────────────────────────────────────
  const hwTitles: Record<string, string[]> = {
    MATH: ['Exercices 3, 5 et 7 page 48', 'Problème sur les fractions', 'Révision : équations du 1er degré'],
    FR: ['Rédaction : décrire son quartier', 'Lecture : chapitre 4 de « Sous l’orage »', 'Conjugaison : le passé simple'],
    ANG: ['Vocabulary list unit 3', 'Write a short letter to a friend'],
    PC: ['TP : compte rendu de l’expérience', 'Exercices sur la masse volumique'],
    SVT: ['Schéma de la cellule végétale', 'Exposé : la désertification au Sahel'],
    HG: ['Carte du Mali : régions et fleuves', 'L’empire du Mali sous Soundiata Keïta'],
    ECM: ['Les droits de l’enfant'], EPS: ['Préparer la tenue de sport'],
  };
  for (const { cs } of Object.values(classMap)) {
    for (const s of cs) {
      const titles = hwTitles[s.code] ?? [];
      for (const [i, t] of titles.entries()) {
        await db.insert(S.homework).values({ classSubjectId: s.id, title: t, description: 'À rendre sur copie double, soigneusement présenté.', dueDate: iso(addDays(today, i * 3 - 4 + Math.floor(rand() * 3))), createdBy: s.teacherId });
      }
      if (['MATH', 'FR', 'PC', 'SVT'].includes(s.code)) {
        const [ex] = await db.insert(S.resources).values({ classSubjectId: s.id, kind: 'EXERCICE', title: `Fiche d’exercices — ${s.code === 'MATH' ? 'Calcul littéral' : s.code === 'FR' ? 'Grammaire' : 'Révisions'}`, description: 'Série d’entraînement pour préparer la composition.', publishAt: addDays(today, -10), createdBy: s.teacherId }).returning();
        await db.insert(S.resources).values({ classSubjectId: s.id, kind: 'CORRIGE', title: `Corrigé — ${ex.title.replace('Fiche d’exercices — ', '')}`, relatedResourceId: ex.id, publishAt: addDays(today, -2), createdBy: s.teacherId });
        await db.insert(S.resources).values({ classSubjectId: s.id, kind: 'COURS', title: 'Résumé de cours du chapitre en cours', publishAt: addDays(today, -15), createdBy: s.teacherId });
      }
    }
  }

  // ─── Absences ────────────────────────────────────────────────
  for (const { st } of allStudents) {
    const n = Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) {
      const d = addDays(today, -1 - Math.floor(rand() * 40));
      if (d.getDay() === 0) continue;
      const type = rand() > 0.4 ? 'ABSENCE' as const : 'RETARD' as const;
      const j = type === 'ABSENCE' ? pick(['NONE', 'ACCEPTED', 'PENDING', 'NONE'] as const) : 'NONE' as const;
      await db.insert(S.attendance).values({ schoolId: st.schoolId, studentId: st.id, classId: st.classId!, date: iso(d), session: pick(['07:30-09:30', '09:45-11:45', '15:00-17:00']),
        type, minutesLate: type === 'RETARD' ? 5 + Math.floor(rand() * 25) : null, justificationStatus: j, justificationReason: j !== 'NONE' ? 'Rendez-vous médical' : null });
    }
  }
  // Une absence récente non justifiée pour Awa (démonstration)
  const awa = allStudents.find((s) => s.st.firstName === 'Awa' && s.st.lastName === 'TRAORÉ')!.st;
  await db.insert(S.attendance).values({ schoolId: awa.schoolId, studentId: awa.id, classId: awa.classId!, date: iso(addDays(today, -1)), session: '07:30-09:30', type: 'ABSENCE' });

  // ─── Annonces ────────────────────────────────────────────────
  const adminA = (await db.select().from(S.users).where(sql`email = 'direction@lycee-excellence.ml'`))[0];
  await db.insert(S.announcements).values([
    { schoolId: schoolA.id, title: 'Réunion parents-professeurs du 1er trimestre', body: 'Chers parents, une réunion se tiendra le samedi 20 décembre à 9h dans la grande salle. Les bulletins du 1er trimestre seront remis à cette occasion. Votre présence est vivement souhaitée.', pinned: true, authorId: adminA.id, publishedAt: addDays(today, -2) },
    { schoolId: schoolA.id, title: 'Congés de fin d’année', body: 'Les cours seront suspendus du 21 décembre au 4 janvier inclus. Reprise le lundi 5 janvier à 7h30.', authorId: adminA.id, publishedAt: addDays(today, -5) },
    { schoolId: schoolA.id, title: 'Sortie pédagogique au Musée National', body: 'Les élèves de 6e visiteront le Musée National du Mali le jeudi 18 décembre. Autorisation parentale à retourner avant mardi.', targetType: 'LEVEL', targetValue: '6e', authorId: adminA.id, publishedAt: addDays(today, -1) },
    { schoolId: schoolB.id, title: 'Journée portes ouvertes', body: 'Le Complexe Scolaire Les Étoiles ouvre ses portes aux familles le samedi 13 décembre de 8h à 12h.', pinned: true, publishedAt: addDays(today, -3) },
  ]);

  // ─── Frais de scolarité & paiements ──────────────────────────
  let receipt = 1;
  for (const school of [schoolA, schoolB]) {
    const c = ctx[school.id];
    const base = school.code === 'LPE' ? 1 : 0.75;
    const items = await db.insert(S.feeItems).values([
      { schoolId: school.id, yearId: c.year.id, label: 'Frais d’inscription', amount: Math.round(25000 * base), dueDate: '2026-10-01' },
      { schoolId: school.id, yearId: c.year.id, label: 'Scolarité — 1re tranche', amount: Math.round(75000 * base), dueDate: '2026-10-31' },
      { schoolId: school.id, yearId: c.year.id, label: 'Scolarité — 2e tranche', amount: Math.round(75000 * base), dueDate: '2027-01-31' },
      { schoolId: school.id, yearId: c.year.id, label: 'Scolarité — 3e tranche', amount: Math.round(75000 * base), dueDate: '2027-04-30' },
    ]).returning();
    for (const { st } of allStudents.filter((s) => s.st.schoolId === school.id)) {
      const isMoussa = st.firstName === 'Moussa' && st.lastName === 'TRAORÉ';
      const payCount = isMoussa ? 1 : rand() > 0.2 ? 2 : 1;
      for (let i = 0; i < payCount; i++) {
        await db.insert(S.payments).values({ schoolId: school.id, studentId: st.id, feeItemId: items[i].id, amount: items[i].amount, method: pick(['ESPECES', 'MOBILE_MONEY', 'MOBILE_MONEY'] as const),
          reference: rand() > 0.5 ? `OM${Math.floor(rand() * 1e8)}` : null, receiptNumber: `R2026-${String(receipt++).padStart(6, '0')}-S`, paidAt: addDays(new Date(items[i].dueDate), -3), recordedBy: null });
      }
    }
  }

  // ─── Messagerie & notifications de démonstration ─────────────
  const mathA = classMap['LPE:6e A'].cs.find((c) => c.code === 'MATH')!;
  const [conv] = await db.insert(S.conversations).values({ schoolId: schoolA.id, studentId: awa.id, parentId: demoParent.id, staffId: mathA.teacherId!, subject: 'Difficultés en fractions', lastMessageAt: addDays(today, -1) }).returning();
  await db.insert(S.messages).values([
    { conversationId: conv.id, senderId: demoParent.id, body: 'Bonjour Monsieur, Awa a du mal avec les fractions. Que pouvons-nous faire à la maison ?', createdAt: addDays(today, -2), readAt: addDays(today, -2) },
    { conversationId: conv.id, senderId: mathA.teacherId!, body: 'Bonjour M. Traoré. Je lui ai donné une fiche d’exercices supplémentaires. 15 minutes par jour suffiront. Je ferai un point avec elle vendredi.', createdAt: addDays(today, -1) },
  ]);
  const kidsIds = allStudents.filter((s) => s.st.lastName === 'TRAORÉ' && demoKids.some((d) => d.first === s.st.firstName && d.cls === s.key)).map((s) => s.st);
  await db.insert(S.notifications).values([
    { userId: demoParent.id, studentId: kidsIds[0].id, type: 'ATTENDANCE', title: `Absence — ${kidsIds[0].firstName}`, body: `${kidsIds[0].firstName} a été notée absente hier (07:30-09:30). Vous pouvez justifier l’absence dans l’application.`, createdAt: addDays(today, -1) },
    { userId: demoParent.id, studentId: kidsIds[1].id, type: 'GRADE', title: `Nouvelle note — ${kidsIds[1].firstName}`, body: 'Physique-Chimie · Devoir surveillé n°1 : 14,5/20', createdAt: addDays(today, -3) },
    { userId: demoParent.id, studentId: kidsIds[2].id, type: 'HOMEWORK', title: `Nouveau devoir — ${kidsIds[2].firstName}`, body: 'Histoire-Géographie : Carte du Mali : régions et fleuves', createdAt: addDays(today, -1) },
    { userId: demoParent.id, studentId: kidsIds[0].id, type: 'MESSAGE', title: 'Nouveau message : Difficultés en fractions', body: 'Bonjour M. Traoré. Je lui ai donné une fiche d’exercices supplémentaires…', createdAt: addDays(today, -1) },
  ]);

  // ─── Autres types d'établissements : médersa et centre de formation ───
  const provisioned: Record<string, string> = {};
  for (const def of [
    { name: 'Médersa Nour Al-Ilm', code: 'MNI', slug: 'medersa-nour', type: 'FRANCO_ARABE' as const, city: 'Bamako — Médina Coura', admin: 'direction@medersa-nour.ml', cls: ['7e année A', '7e année'] },
    { name: 'Centre de Formation Professionnelle Sabati', code: 'CFS', slug: 'cfp-sabati', type: 'CENTRE_FORMATION' as const, city: 'Ségou', admin: 'direction@cfp-sabati.ml', cls: ['CAP Électricité 1', 'CAP 1re année'] },
  ]) {
    const r = await provisionSchool(db, { name: def.name, code: def.code, slug: def.slug, type: def.type, city: def.city }, 2026);
    provisioned[def.code] = r.school.id;
    await db.insert(S.users).values({ schoolId: r.school.id, role: 'SCHOOL_ADMIN', firstName: 'Directeur', lastName: def.code, email: def.admin, passwordHash: pw.dir, mustChangePassword: false });
    const [cls] = await db.insert(S.classes).values({ schoolId: r.school.id, yearId: r.year.id, name: def.cls[0], level: def.cls[1] }).returning();
    await db.insert(S.classSubjects).values(r.subjects.map((sub) => ({ classId: cls.id, subjectId: sub.id, coefficient: 2 })));
    await db.insert(S.students).values(Array.from({ length: 12 }, (_, i) => ({
      schoolId: r.school.id, matricule: `${def.code}2026${String(i + 1).padStart(4, '0')}`, firstName: pick(i % 2 ? FIRST_F : FIRST_M), lastName: pick(LAST),
      gender: i % 2 ? 'F' : 'M', classId: cls.id,
    })));
  }

  // ─── Marque blanche : chaque établissement peut porter sa propre identité ───
  const brands = await db.insert(S.brandings).values([
    { schoolId: schoolB.id, version: 1, config: {
      identity: { productName: 'Étoiles Connect', shortName: 'Étoiles', tagline: 'Former pour briller' },
      colors: { primary: '#3730a3', accent: '#f59e0b', sidebarStyle: 'brand', background: '#f8fafc' },
      typography: { font: 'Poppins', headingFont: 'Poppins' }, shape: { radius: 'xl' },
      login: { layout: 'centered', headline: 'Former pour briller — l’espace numérique des Étoiles' },
      documents: { headerStyle: 'minimal', signatoryName: 'Ousmane DIABATÉ', signatoryTitle: 'Le Directeur' },
      communications: { smsSender: 'LesEtoiles', smsSignature: 'École Les Étoiles' },
      pwa: { name: 'Étoiles Connect — Parents', shortName: 'Étoiles', themeColor: '#312e81' },
    } },
    { schoolId: provisioned.MNI, version: 1, config: {
      identity: { productName: 'Nour Connect', shortName: 'Nour', tagline: 'Le savoir est lumière' },
      colors: { primary: '#166534', accent: '#ca8a04', sidebarStyle: 'light', background: '#f7fbf7' },
      typography: { font: 'Source Sans 3', headingFont: 'Source Sans 3' },
      documents: { headerStyle: 'classic', signatoryTitle: 'Le Directeur de la médersa' },
      communications: { smsSender: 'MedersaNour' },
    } },
  ]).returning();
  await db.insert(S.brandingHistory).values(brands.map((b) => ({ brandingId: b.id, schoolId: b.schoolId, version: 1, config: b.config })));
  // Noms d'expéditeur SMS : l'un approuvé par l'opérateur, l'autre en attente (SMS envoyés sous « Kalanje », signés « Médersa Nour Al-Ilm »)
  await db.insert(S.smsSenders).values([
    { schoolId: schoolB.id, sender: 'LesEtoiles', status: 'APPROVED', provider: 'manuel', requestedAt: addDays(today, -20), decidedAt: addDays(today, -12) },
    { schoolId: provisioned.MNI, sender: 'MedersaNour', status: 'PENDING', provider: 'manuel', requestedAt: addDays(today, -2) },
  ]);

  log('✔ Données de démonstration créées');
  log('  Super-admin     : admin@kalanje.com / Admin@2026');
  log('  Direction (LPE) : direction@lycee-excellence.ml / Direction@2026');
  log(`  Enseignant      : ${teacherPhones[0]} / Prof@2026  (mathématiques, Lycée L’Excellence)`);
  log('  Parent (3 enfants, 2 écoles) : +22376123456 / Parent@2026');
  return { schoolA, schoolB, demoParent };
}

if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  runMigrations().then(() => seedDatabase()).then(() => Promise.all([pool.end(), appPool.end()])).catch((e) => { console.error(e); process.exit(1); });
}
