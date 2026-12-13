import {
  pgTable, uuid, text, timestamp, boolean, integer, doublePrecision, jsonb, date, pgEnum, bigserial, bigint, customType,
  uniqueIndex, index, real, type AnyPgColumn,
} from 'drizzle-orm/pg-core';

// ─── Énumérations ────────────────────────────────────────────────
/** Types d'établissements du système éducatif malien. */
export const schoolTypeEnum = pgEnum('school_type', ['PRESCOLAIRE', 'FONDAMENTAL', 'LYCEE', 'FRANCO_ARABE', 'CENTRE_FORMATION', 'SUPERIEUR', 'COMPLEXE']);
export const roleEnum = pgEnum('role', ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']);
export const studentStatusEnum = pgEnum('student_status', ['ACTIVE', 'ARCHIVED']);
export const relationshipEnum = pgEnum('relationship', ['PERE', 'MERE', 'TUTEUR', 'AUTRE']);
export const assessmentTypeEnum = pgEnum('assessment_type', ['DEVOIR', 'INTERROGATION', 'COMPOSITION']);
export const publishStatusEnum = pgEnum('publish_status', ['DRAFT', 'PUBLISHED']);
export const resourceKindEnum = pgEnum('resource_kind', ['EXERCICE', 'CORRIGE', 'COURS']);
export const attendanceTypeEnum = pgEnum('attendance_type', ['ABSENCE', 'RETARD']);
export const justificationEnum = pgEnum('justification_status', ['NONE', 'PENDING', 'ACCEPTED', 'REJECTED']);
export const targetEnum = pgEnum('announcement_target', ['ALL', 'LEVEL', 'CLASS']);
export const paymentMethodEnum = pgEnum('payment_method', ['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'CARTE', 'AUTRE']);

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').defaultNow().notNull();

export type SchoolSettings = {
  showRank: boolean; gradeScale: number; periodLabel: string; currency: string;
  periodType?: 'TRIMESTRE' | 'SEMESTRE';
  labels?: { student: string; students: string; class: string; classes: string; teacher: string };
  languages?: string[]; primaryColor?: string;
  modules?: Partial<Record<'grades' | 'homework' | 'timetable' | 'attendance' | 'fees' | 'messaging' | 'announcements' | 'onlinePayments' | 'studentSpace', boolean>>;
  /** Nom de l'établissement en arabe (bulletins bilingues des Écoles Franco-Arabes / médersas). */
  nameAr?: string;
  /** Langue des bulletins : français, arabe ou bilingue (deux colonnes). */
  reportCardLanguage?: 'fr' | 'ar' | 'bilingue';
  studentSpace?: StudentSpaceSettings;
  /** Acheminement des messages aux familles (canaux, cascade, heures de silence, relais hors connexion). */
  messaging?: MessagingPolicy;
};
export type MessagingPolicy = {
  routes?: Partial<Record<string, ('PUSH' | 'WHATSAPP' | 'TELEGRAM' | 'SIGNAL' | 'SMS' | 'EMAIL')[]>>;
  strategy?: Partial<Record<string, 'ALL' | 'FIRST'>>;
  smsOnlyImportant?: boolean;
  smsTransports?: ('SMS_HTTP' | 'SMS_ANDROID' | 'SMS_MODEM')[];
  quietHours?: { from: string; to: string } | null;
  urgentTypes?: string[];
  dailySmsCap?: number;
  offlineRelay?: boolean;
  relayAfterMinutes?: number;
};
/** Espace élève / étudiant / apprenant : entièrement paramétrable par établissement. */
export type StudentSpaceSettings = {
  /** Appellation affichée (sinon celle des libellés de l'établissement). */
  audience?: 'ELEVE' | 'ETUDIANT' | 'APPRENANT';
  features?: Partial<Record<'courses' | 'exercises' | 'selfAssessment' | 'grades' | 'timetable' | 'homework' | 'attendance' | 'announcements' | 'leaderboard' | 'reportCard', boolean>>;
  /** Niveaux concernés (vide = tous), ex. ["6e", "Terminale"]. */
  levels?: string[];
  /** Identifiant de connexion généré : matricule ou prenom.nom. */
  usernameFormat?: 'MATRICULE' | 'PRENOM_NOM';
  /** Réglages par défaut des nouveaux exercices. */
  quizDefaults?: { maxAttempts?: number; timeLimitMin?: number; showCorrection?: 'IMMEDIATE' | 'AFTER_LAST_ATTEMPT' | 'AFTER_CLOSE' | 'NEVER'; scoring?: 'BEST' | 'LAST' | 'AVERAGE'; passPercent?: number; shuffleQuestions?: boolean };
  /** Échelle d'auto-évaluation (4 niveaux). */
  selfScale?: [string, string, string, string];
  /** Les parents voient les résultats des exercices de leur enfant. */
  shareWithParents?: boolean;
  /** Plage horaire d'accès (ex. 06:00–22:00), vide = libre. */
  accessHours?: { from: string; to: string } | null;
  welcomeMessage?: string;
};
export type NotifyPrefs = { push: boolean; sms: boolean; email: boolean; whatsapp?: boolean; telegram?: boolean; signal?: boolean };

// ─── Établissements & utilisateurs ───────────────────────────────
export const schools = pgTable('schools', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  /** Identifiant d'URL : lycee-excellence.kalanje.com */
  slug: text('slug').notNull().unique(),
  type: schoolTypeEnum('type').notNull().default('COMPLEXE'),
  city: text('city'),
  address: text('address'),
  phone: text('phone'),
  email: text('email'),
  motto: text('motto'),
  settings: jsonb('settings').$type<SchoolSettings>().notNull()
    .default({ showRank: true, gradeScale: 20, periodLabel: 'Trimestre', currency: 'FCFA' }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id),
  role: roleEnum('role').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  phone: text('phone').unique(),
  email: text('email').unique(),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  lastLoginAt: ts('last_login_at'),
  pushToken: text('push_token'),
  /** Incrémenté à chaque changement de mot de passe / désactivation : révoque instantanément toutes les sessions. */
  tokenVersion: integer('token_version').notNull().default(0),
  mfaEnabled: boolean('mfa_enabled').notNull().default(false),
  /** Secret TOTP chiffré (AES-256-GCM). */
  mfaSecret: text('mfa_secret'),
  /** Dernier intervalle TOTP accepté : un code ne sert qu'une fois (anti-rejeu). */
  mfaLastStep: bigint('mfa_last_step', { mode: 'number' }),
  updatedAt: ts('updated_at').defaultNow().notNull(),
  notifyPrefs: jsonb('notify_prefs').$type<NotifyPrefs>().notNull().default({ push: true, sms: true, email: true }),
  locale: text('locale').notNull().default('fr'),
  /** Compte élève/étudiant/apprenant : élève rattaché (rôle STUDENT). */
  studentId: uuid('student_id').references((): AnyPgColumn => students.id, { onDelete: 'cascade' }),
  /** Identifiant de connexion des comptes élèves (souvent le matricule). */
  username: text('username'),
  createdAt: createdAt(),
}, (t) => [index('users_school_role_idx').on(t.schoolId, t.role)]);

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  createdAt: createdAt(),
});

export const passwordResets = pgTable('password_resets', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

// ─── Structure pédagogique ───────────────────────────────────────
export const academicYears = pgTable('academic_years', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  label: text('label').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: createdAt(),
});

export const periods = pgTable('periods', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  yearId: uuid('year_id').notNull().references(() => academicYears.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  position: integer('position').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  isClosed: boolean('is_closed').notNull().default(false),
});

export const classes = pgTable('classes', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  yearId: uuid('year_id').notNull().references(() => academicYears.id),
  name: text('name').notNull(),
  level: text('level').notNull(),
  room: text('room'),
  mainTeacherId: uuid('main_teacher_id').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('classes_year_name_uq').on(t.yearId, t.name)]);

export const subjects = pgTable('subjects', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  name: text('name').notNull(),
  /** Intitulé en arabe (écoles franco-arabes / médersas). */
  nameAr: text('name_ar'),
  code: text('code').notNull(),
  color: text('color').notNull().default('#2563eb'),
}, (t) => [uniqueIndex('subjects_school_code_uq').on(t.schoolId, t.code)]);

/** Matière enseignée dans une classe : coefficient + enseignant affecté. */
export const classSubjects = pgTable('class_subjects', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  classId: uuid('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  subjectId: uuid('subject_id').notNull().references(() => subjects.id),
  teacherId: uuid('teacher_id').references(() => users.id),
  coefficient: doublePrecision('coefficient').notNull().default(1),
}, (t) => [uniqueIndex('class_subject_uq').on(t.classId, t.subjectId)]);

// ─── Élèves & rattachements ──────────────────────────────────────
export const students = pgTable('students', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  matricule: text('matricule').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  gender: text('gender'),
  birthDate: date('birth_date'),
  photoFileId: uuid('photo_file_id'),
  classId: uuid('class_id').references(() => classes.id),
  status: studentStatusEnum('status').notNull().default('ACTIVE'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('students_school_matricule_uq').on(t.schoolId, t.matricule), index('students_class_idx').on(t.classId)]);

export const guardianships = pgTable('guardianships', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  parentId: uuid('parent_id').notNull().references(() => users.id),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  relationship: relationshipEnum('relationship').notNull().default('TUTEUR'),
  isPrimary: boolean('is_primary').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('guardianship_uq').on(t.parentId, t.studentId)]);

// ─── Évaluations & notes ─────────────────────────────────────────
export const assessments = pgTable('assessments', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  periodId: uuid('period_id').notNull().references(() => periods.id),
  title: text('title').notNull(),
  type: assessmentTypeEnum('type').notNull().default('DEVOIR'),
  date: date('date').notNull(),
  maxScore: doublePrecision('max_score').notNull().default(20),
  weight: doublePrecision('weight').notNull().default(1),
  status: publishStatusEnum('status').notNull().default('DRAFT'),
  createdBy: uuid('created_by').references(() => users.id),
  publishedAt: ts('published_at'),
  createdAt: createdAt(),
}, (t) => [index('assessments_cs_period_idx').on(t.classSubjectId, t.periodId)]);

export const grades = pgTable('grades', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  assessmentId: uuid('assessment_id').notNull().references(() => assessments.id, { onDelete: 'cascade' }),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  score: doublePrecision('score'),
  absent: boolean('absent').notNull().default(false),
  comment: text('comment'),
  updatedAt: ts('updated_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('grade_uq').on(t.assessmentId, t.studentId)]);

/** Appréciations du bulletin. classSubjectId nul = appréciation générale. */
export const reportComments = pgTable('report_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  periodId: uuid('period_id').notNull().references(() => periods.id),
  classSubjectId: uuid('class_subject_id').references(() => classSubjects.id, { onDelete: 'cascade' }),
  comment: text('comment').notNull(),
  authorId: uuid('author_id').references(() => users.id),
  updatedAt: ts('updated_at').defaultNow().notNull(),
});

// ─── Devoirs, ressources, fichiers ───────────────────────────────
export const homework = pgTable('homework', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description'),
  dueDate: date('due_date').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('homework_due_idx').on(t.dueDate)]);

export const resources = pgTable('resources', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  kind: resourceKindEnum('kind').notNull().default('EXERCICE'),
  title: text('title').notNull(),
  description: text('description'),
  relatedResourceId: uuid('related_resource_id'),
  publishAt: ts('publish_at').defaultNow().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

export const files = pgTable('files', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id),
  ownerType: text('owner_type').notNull(), // homework | resource | attendance | announcement | message | student
  ownerId: uuid('owner_id').notNull(),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  storagePath: text('storage_path').notNull(),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('files_owner_idx').on(t.ownerType, t.ownerId)]);

// ─── Emploi du temps ─────────────────────────────────────────────
export const timetableSlots = pgTable('timetable_slots', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  classId: uuid('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  dayOfWeek: integer('day_of_week').notNull(), // 1 = lundi … 6 = samedi
  startTime: text('start_time').notNull(), // "08:00"
  endTime: text('end_time').notNull(),
  room: text('room'),
});

// ─── Vie scolaire ────────────────────────────────────────────────
export const attendance = pgTable('attendance', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  classId: uuid('class_id').notNull().references(() => classes.id),
  date: date('date').notNull(),
  session: text('session'), // ex. "08:00-10:00" ou "Matinée"
  type: attendanceTypeEnum('type').notNull(),
  minutesLate: integer('minutes_late'),
  recordedBy: uuid('recorded_by').references(() => users.id),
  justificationStatus: justificationEnum('justification_status').notNull().default('NONE'),
  justificationReason: text('justification_reason'),
  justifiedBy: uuid('justified_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('attendance_student_date_idx').on(t.studentId, t.date)]);

// ─── Communication ───────────────────────────────────────────────
export const announcements = pgTable('announcements', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  title: text('title').notNull(),
  body: text('body').notNull(),
  targetType: targetEnum('target_type').notNull().default('ALL'),
  targetValue: text('target_value'), // niveau ("6e") ou id de classe
  pinned: boolean('pinned').notNull().default(false),
  authorId: uuid('author_id').references(() => users.id),
  publishedAt: ts('published_at').defaultNow().notNull(),
});

export const announcementReads = pgTable('announcement_reads', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  announcementId: uuid('announcement_id').notNull().references(() => announcements.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  readAt: ts('read_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('announcement_read_uq').on(t.announcementId, t.userId)]);

export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id').notNull().references(() => users.id),
  staffId: uuid('staff_id').notNull().references(() => users.id),
  subject: text('subject').notNull(),
  lastMessageAt: ts('last_message_at').defaultNow().notNull(),
  createdAt: createdAt(),
});

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  conversationId: uuid('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  senderId: uuid('sender_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  readAt: ts('read_at'),
  createdAt: createdAt(),
}, (t) => [index('messages_conv_idx').on(t.conversationId, t.createdAt)]);

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'), // rempli automatiquement par trigger (cloisonnement RLS + synchronisation)
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  studentId: uuid('student_id').references(() => students.id, { onDelete: 'cascade' }),
  type: text('type').notNull(), // GRADE | HOMEWORK | RESOURCE | ATTENDANCE | ANNOUNCEMENT | MESSAGE | PAYMENT
  title: text('title').notNull(),
  body: text('body').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>(),
  readAt: ts('read_at'),
  /** Envoyer aussi par SMS (absences, notes, urgences). */
  sms: boolean('sms').notNull().default(false),
  /** Date d'envoi push/SMS/e-mail par le dispatcher (null = à envoyer). */
  dispatchedAt: ts('dispatched_at'),
  /** Nœud local qui a relayé la notification (modem GSM…) pendant une coupure d'Internet. */
  relayedBy: text('relayed_by'),
  createdAt: createdAt(),
}, (t) => [index('notifications_user_idx').on(t.userId, t.createdAt), index('notifications_dispatch_idx').on(t.dispatchedAt)]);

// ─── Frais de scolarité ──────────────────────────────────────────
export const feeItems = pgTable('fee_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  yearId: uuid('year_id').notNull().references(() => academicYears.id),
  classId: uuid('class_id').references(() => classes.id), // nul = toutes les classes
  label: text('label').notNull(),
  amount: integer('amount').notNull(),
  dueDate: date('due_date').notNull(),
});

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  studentId: uuid('student_id').notNull().references(() => students.id),
  feeItemId: uuid('fee_item_id').references(() => feeItems.id),
  amount: integer('amount').notNull(),
  method: paymentMethodEnum('method').notNull().default('ESPECES'),
  /** Opérateur mobile money : Orange Money, Moov Money, Wave, Sama Money… */
  operator: text('operator'),
  reference: text('reference'),
  receiptNumber: text('receipt_number').notNull().unique(),
  paidAt: ts('paid_at').defaultNow().notNull(),
  recordedBy: uuid('recorded_by').references(() => users.id),
});

// ─── Audit ───────────────────────────────────────────────────────
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Chaînage cryptographique (trigger) : toute altération casse la chaîne. */
  seq: bigserial('seq', { mode: 'number' }).notNull().unique(),
  nodeId: text('node_id'),
  prevHash: text('prev_hash'),
  hash: text('hash'),
  schoolId: uuid('school_id'),
  userId: uuid('user_id'),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  ip: text('ip'),
  createdAt: createdAt(),
}, (t) => [index('audit_school_idx').on(t.schoolId, t.createdAt)]);

// ─── Synchronisation hybride (instance locale ↔ serveur central) ──
/** Journal des changements alimenté par triggers PostgreSQL sur toutes les tables métier. */
export const syncLog = pgTable('sync_log', {
  seq: bigserial('seq', { mode: 'number' }).primaryKey(),
  tableName: text('table_name').notNull(),
  pk: text('pk').notNull(),
  op: text('op').notNull(), // U = insertion/mise à jour, D = suppression
  schoolId: uuid('school_id'),
  row: jsonb('row'),
  changedAt: ts('changed_at').notNull(),
  origin: text('origin').notNull(),
}, (t) => [index('sync_log_row_idx').on(t.tableName, t.pk, t.seq), index('sync_log_school_idx').on(t.schoolId, t.seq)]);

/** État local de la synchronisation (curseurs, dernier contact). */
export const syncState = pgTable('sync_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: ts('updated_at').defaultNow().notNull(),
});

/** Instances locales enrôlées auprès du serveur central (un jeton par instance). */
export const syncNodes = pgTable('sync_nodes', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  lastSeenAt: ts('last_seen_at'),
  lastIp: text('last_ip'),
  revokedAt: ts('revoked_at'),
  /** Code d'enrôlement à usage unique (haché) et son expiration ; date de l'enrôlement effectif. */
  enrollCodeHash: text('enroll_code_hash'),
  enrollExpiresAt: ts('enroll_expires_at'),
  enrolledAt: ts('enrolled_at'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});

/** Changements qui n'ont pas pu être appliqués automatiquement (à arbitrer par l'administration). */
export const syncConflicts = pgTable('sync_conflicts', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  tableName: text('table_name').notNull(),
  pk: text('pk').notNull(),
  incoming: jsonb('incoming'),
  error: text('error').notNull(),
  origin: text('origin').notNull(),
  resolvedAt: ts('resolved_at'),
  resolvedBy: uuid('resolved_by'),
  createdAt: createdAt(),
});

// ─── Marque blanche ───────────────────────────────────────────────
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * Identité visuelle. Une ligne « plateforme » (school_id nul) définit la marque de toute l'instance
 * (revendeur, ministère, réseau d'écoles) ; chaque établissement peut la surcharger dans la limite des permissions.
 */
export const brandings = pgTable('brandings', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }).unique(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  version: integer('version').notNull().default(1),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').defaultNow().notNull(),
});

/** Historique des versions (restauration en un clic). */
export const brandingHistory = pgTable('branding_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  brandingId: uuid('branding_id').notNull().references(() => brandings.id, { onDelete: 'cascade' }),
  schoolId: uuid('school_id'),
  version: integer('version').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
}, (t) => [index('branding_history_idx').on(t.brandingId, t.version)]);

/** Logos, icônes, images de fond, signatures et cachets : stockés en base pour fonctionner hors connexion. */
export const brandAssets = pgTable('brand_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  data: bytea('data').notNull(),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});

/** Domaines personnalisés (ex. portail.lycee-excellence.ml), validés par enregistrement DNS TXT. */
export const customDomains = pgTable('custom_domains', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  domain: text('domain').notNull().unique(),
  verificationToken: text('verification_token').notNull(),
  verifiedAt: ts('verified_at'),
  createdAt: createdAt(),
});

/** Code de consentement envoyé au parent avant de rattacher son compte existant à un nouvel établissement. */
export const parentLinkConsents = pgTable('parent_link_consents', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

/** Registre des noms d'expéditeur SMS : un nom n'est utilisé qu'une fois approuvé par l'opérateur (null = plateforme). */
export const smsSenders = pgTable('sms_senders', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
  sender: text('sender').notNull(),
  status: text('status').$type<'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED'>().notNull().default('PENDING'),
  provider: text('provider'),
  providerRef: text('provider_ref'),
  reason: text('reason'),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
  requestedAt: ts('requested_at').notNull().defaultNow(),
  submittedAt: ts('submitted_at'),
  decidedAt: ts('decided_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// ─── Paiement en ligne (mobile money, cartes) ────────────────────
export type OnlinePaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
export interface GatewaySettings {
  /** Moyens proposés par cette passerelle (ORANGE_MONEY, MOOV_MONEY, WAVE, SAMA_MONEY, CARD…). */
  methods?: string[];
  /** Frais : à la charge de l'établissement (ABSORB) ou ajoutés au montant payé par la famille (PASS). */
  feePolicy?: 'ABSORB' | 'PASS';
  feePercent?: number; feeFixed?: number;
  minAmount?: number; maxAmount?: number;
  /** Ordre d'affichage côté parents. */
  position?: number;
  /** Paramètres non secrets propres au connecteur (pays, identifiant de site, URL de base…). */
  options?: Record<string, string>;
  /** Paiement partiel autorisé (sinon le solde exact du frais). */
  allowPartial?: boolean;
  /** Durée de validité d'une demande de paiement (minutes). */
  expiryMinutes?: number;
}
export const paymentGateways = pgTable('payment_gateways', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  connector: text('connector').notNull(),
  label: text('label').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  mode: text('mode').$type<'sandbox' | 'live'>().notNull().default('sandbox'),
  /** Identifiants chiffrés (AES-256-GCM), jamais renvoyés en clair. */
  credentialsEnc: text('credentials_enc'),
  settings: jsonb('settings').$type<GatewaySettings>().notNull().default({}),
  /** Secret propre à la passerelle, inclus dans l'URL de notification (webhook). */
  webhookSecret: text('webhook_secret').notNull(),
  lastTestAt: ts('last_test_at'),
  lastTestOk: boolean('last_test_ok'),
  lastTestMessage: text('last_test_message'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
export const onlinePayments = pgTable('online_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  feeItemId: uuid('fee_item_id').references(() => feeItems.id, { onDelete: 'set null' }),
  payerId: uuid('payer_id').references(() => users.id, { onDelete: 'set null' }),
  gatewayId: uuid('gateway_id').references(() => paymentGateways.id, { onDelete: 'set null' }),
  method: text('method').notNull(),
  connector: text('connector').notNull(),
  reference: text('reference').notNull().unique(),
  amount: integer('amount').notNull(),
  fees: integer('fees').notNull().default(0),
  total: integer('total').notNull(),
  currency: text('currency').notNull().default('XOF'),
  status: text('status').$type<OnlinePaymentStatus>().notNull().default('PENDING'),
  providerRef: text('provider_ref'),
  checkoutUrl: text('checkout_url'),
  payerPhone: text('payer_phone'),
  paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
  failureReason: text('failure_reason'),
  providerData: jsonb('provider_data').$type<Record<string, unknown>>().notNull().default({}),
  expiresAt: ts('expires_at').notNull(),
  completedAt: ts('completed_at'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
export const paymentEvents = pgTable('payment_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
  onlinePaymentId: uuid('online_payment_id').references(() => onlinePayments.id, { onDelete: 'cascade' }),
  gatewayId: uuid('gateway_id').references(() => paymentGateways.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(),
  signatureOk: boolean('signature_ok'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

// ─── Canaux de communication (SMS, modem GSM, WhatsApp, Telegram, Signal) ──
export type ChannelKind = 'SMS_HTTP' | 'SMS_MODEM' | 'SMS_ANDROID' | 'WHATSAPP' | 'TELEGRAM' | 'SIGNAL' | 'EMAIL';
export const channelConfigs = pgTable('channel_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** null = configuration de la plateforme (super-administrateur). */
  schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
  channel: text('channel').$type<ChannelKind>().notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** Instance qui porte le canal (modem branché sur le serveur local) ; null = toutes. */
  nodeId: text('node_id'),
  configEnc: text('config_enc'),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  lastTestAt: ts('last_test_at'),
  lastTestOk: boolean('last_test_ok'),
  lastTestMessage: text('last_test_message'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
export const userChannels = pgTable('user_channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channel: text('channel').$type<'WHATSAPP' | 'TELEGRAM' | 'SIGNAL'>().notNull(),
  address: text('address'),
  linkCode: text('link_code'),
  linkExpiresAt: ts('link_expires_at'),
  verifiedAt: ts('verified_at'),
  createdAt: createdAt(),
});
export const messageDeliveries = pgTable('message_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
  notificationId: uuid('notification_id').references(() => notifications.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  channel: text('channel').notNull(),
  status: text('status').notNull(),
  error: text('error'),
  nodeId: text('node_id'),
  createdAt: createdAt(),
});

// ─── Espace élève : cours, exercices, auto-évaluation ────────────
export const courses = pgTable('courses', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  color: text('color'),
  status: text('status').$type<'DRAFT' | 'PUBLISHED' | 'ARCHIVED'>().notNull().default('DRAFT'),
  publishAt: ts('publish_at'),
  position: integer('position').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
export const courseLessons = pgTable('course_lessons', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  /** Contenu en Markdown simplifié (titres, listes, gras, liens, formules simples). */
  content: text('content').notNull().default(''),
  videoUrl: text('video_url'),
  durationMin: integer('duration_min'),
  position: integer('position').notNull().default(0),
  published: boolean('published').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
export interface QuizSettings {
  /** Nombre de tentatives (0 = illimité). */
  maxAttempts?: number;
  /** Durée limite en minutes (0 = sans limite). */
  timeLimitMin?: number;
  shuffleQuestions?: boolean;
  /** Quand montrer la correction : immédiatement, après la dernière tentative, après la fermeture, jamais. */
  showCorrection?: 'IMMEDIATE' | 'AFTER_LAST_ATTEMPT' | 'AFTER_CLOSE' | 'NEVER';
  /** Note retenue : meilleure, dernière ou moyenne des tentatives. */
  scoring?: 'BEST' | 'LAST' | 'AVERAGE';
  /** Seuil de réussite (%). */
  passPercent?: number;
  opensAt?: string | null; closesAt?: string | null;
}
export const quizzes = pgTable('quizzes', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  courseId: uuid('course_id').references(() => courses.id, { onDelete: 'set null' }),
  lessonId: uuid('lesson_id').references(() => courseLessons.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  kind: text('kind').$type<'PRACTICE' | 'ASSESSED' | 'SELF_EVAL'>().notNull().default('PRACTICE'),
  settings: jsonb('settings').$type<QuizSettings>().notNull().default({}),
  status: text('status').$type<'DRAFT' | 'PUBLISHED' | 'CLOSED'>().notNull().default('DRAFT'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
export type QuestionType = 'SINGLE' | 'MULTIPLE' | 'TRUE_FALSE' | 'NUMERIC' | 'SHORT_TEXT';
export const quizQuestions = pgTable('quiz_questions', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  quizId: uuid('quiz_id').notNull().references(() => quizzes.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  type: text('type').$type<QuestionType>().notNull(),
  prompt: text('prompt').notNull(),
  choices: jsonb('choices').$type<string[]>().notNull().default([]),
  /** SINGLE : index ; MULTIPLE : index[] ; TRUE_FALSE : booléen ; NUMERIC : { value, tolerance } ; SHORT_TEXT : réponses acceptées. */
  answer: jsonb('answer').$type<unknown>().notNull(),
  points: real('points').notNull().default(1),
  explanation: text('explanation').notNull().default(''),
  competency: text('competency'),
});
export const quizAttempts = pgTable('quiz_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  quizId: uuid('quiz_id').notNull().references(() => quizzes.id, { onDelete: 'cascade' }),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  startedAt: ts('started_at').notNull().defaultNow(),
  submittedAt: ts('submitted_at'),
  score: real('score'),
  maxScore: real('max_score'),
  answers: jsonb('answers').$type<Record<string, unknown>>().notNull().default({}),
  details: jsonb('details').$type<Record<string, { correct: boolean; points: number }>>().notNull().default({}),
  questionOrder: jsonb('question_order').$type<string[]>().notNull().default([]),
});
export const lessonProgress = pgTable('lesson_progress', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  lessonId: uuid('lesson_id').notNull().references(() => courseLessons.id, { onDelete: 'cascade' }),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  completedAt: ts('completed_at').notNull().defaultNow(),
});
export const selfAssessments = pgTable('self_assessments', {
  id: uuid('id').primaryKey().defaultRandom(),
  schoolId: uuid('school_id'),
  studentId: uuid('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  classSubjectId: uuid('class_subject_id').notNull().references(() => classSubjects.id, { onDelete: 'cascade' }),
  competency: text('competency').notNull(),
  /** 1 = je découvre · 2 = je progresse · 3 = je maîtrise · 4 = je peux l'expliquer */
  level: integer('level').notNull(),
  note: text('note').notNull().default(''),
  createdAt: createdAt(),
});
