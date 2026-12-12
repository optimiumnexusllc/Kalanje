export interface Period { id: string; yearId: string; name: string; position: number; startDate: string; endDate: string; isClosed: boolean }
export interface Year { id: string; label: string; startDate: string; endDate: string; isCurrent: boolean; periods: Period[] }
export interface ClassRow { id: string; name: string; level: string; room: string | null; yearId: string; mainTeacherId: string | null; mainTeacherName: string | null; studentCount: number }
export interface Subject { id: string; name: string; nameAr: string | null; code: string; color: string }
export interface ClassSubject { id: string; classId: string; subjectId: string; subjectName: string; subjectCode: string; color: string; coefficient: number; teacherId: string | null; teacherName: string | null }
export interface Teaching { id: string; classId: string; className: string; level: string; subjectId: string; subjectName: string; color: string; coefficient: number; teacherId: string | null }
export interface Student { id: string; matricule: string; firstName: string; lastName: string; gender: string | null; birthDate: string | null; classId: string | null; className?: string | null; status: 'ACTIVE' | 'ARCHIVED'; guardianCount?: number; photoFileId?: string | null }
export interface UserRow { id: string; role: string; firstName: string; lastName: string; phone: string | null; email: string | null; isActive: boolean; mustChangePassword: boolean; lastLoginAt: string | null; childrenCount?: number }
export interface Assessment { id: string; classSubjectId: string; periodId: string; title: string; type: 'DEVOIR' | 'INTERROGATION' | 'COMPOSITION'; date: string; maxScore: number; weight: number; status: 'DRAFT' | 'PUBLISHED' }
export interface Attachment { id: string; filename: string; size: number; mimeType: string }
export interface Homework { id: string; classSubjectId: string; title: string; description: string | null; dueDate: string; subjectName: string; color: string; className: string; attachments: Attachment[] }
export interface Resource { id: string; classSubjectId: string; kind: 'EXERCICE' | 'CORRIGE' | 'COURS'; title: string; description: string | null; publishAt: string; subjectName: string; color: string; className: string; attachments: Attachment[] }
export interface AttendanceRow { id: string; studentId: string; studentName: string; matricule: string; className: string; date: string; session: string | null; type: 'ABSENCE' | 'RETARD'; minutesLate: number | null; justificationStatus: 'NONE' | 'PENDING' | 'ACCEPTED' | 'REJECTED'; justificationReason: string | null }
export interface Announcement { id: string; title: string; body: string; targetType: 'ALL' | 'LEVEL' | 'CLASS'; targetValue: string | null; pinned: boolean; publishedAt: string; authorName: string | null; readCount?: number }
export interface Conversation { id: string; studentId: string; studentName: string; subject: string; parentName: string; staffName: string; lastMessage: string; lastMessageAt: string; unread: number }
export interface Message { id: string; body: string; createdAt: string; senderName: string; senderRole: string; mine: boolean }
export interface FeeItem { id: string; yearId: string; classId: string | null; className: string; label: string; amount: number; dueDate: string }
export interface Payment { id: string; studentId: string; studentName: string; matricule: string; feeLabel: string; amount: number; method: string; reference: string | null; receiptNumber: string; paidAt: string }
export type SchoolType = 'PRESCOLAIRE' | 'FONDAMENTAL' | 'LYCEE' | 'FRANCO_ARABE' | 'CENTRE_FORMATION' | 'SUPERIEUR' | 'COMPLEXE';
export interface Labels { student: string; students: string; class: string; classes: string; teacher: string }
export interface School { id: string; name: string; code: string; slug: string; type: SchoolType; city: string | null; address: string | null; phone: string | null; email: string | null; motto: string | null; isActive: boolean; studentCount?: number;
  settings: { showRank: boolean; gradeScale: number; periodLabel: string; currency: string; periodType?: 'TRIMESTRE' | 'SEMESTRE'; labels?: Labels; languages?: string[]; primaryColor?: string; modules?: Record<string, boolean> } }
export interface SubjectResult { classSubjectId: string; subjectName: string; subjectCode: string; color: string; coefficient: number; teacherName: string | null; average: number | null; classAverage: number | null; min: number | null; max: number | null; rank: number | null; comment: string | null;
  assessments: { id: string; title: string; type: string; date: string; maxScore: number; weight: number; score: number | null; absent: boolean }[] }
export interface StudentReport { studentId: string; firstName: string; lastName: string; matricule: string; generalAverage: number | null; rank: number | null; generalComment: string | null; subjects: SubjectResult[] }
export interface ClassReport { classId: string; className: string; periodId: string; scale: number; periodName: string; studentCount: number; classAverage: number | null; minAverage: number | null; maxAverage: number | null; students: StudentReport[] }
