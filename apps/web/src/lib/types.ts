export interface Child {
  id: string; firstName: string; lastName: string; matricule: string; gender: string | null; birthDate: string | null; photoFileId: string | null;
  relationship: string; classId: string | null; className: string | null; level: string | null; yearId: string | null;
  school: { id: string; name: string; city: string | null; showRank: boolean; currency: string; gradeScale?: number;
    labels?: { student: string; students: string; class: string; classes: string; teacher: string } | null; modules?: Record<string, boolean> };
}
export interface Attachment { id: string; filename: string; size: number; mimeType: string }
export interface Homework { id: string; title: string; description: string | null; dueDate: string; subjectName: string; color: string; className: string; attachments: Attachment[] }
export interface Resource { id: string; kind: 'EXERCICE' | 'CORRIGE' | 'COURS'; title: string; description: string | null; publishAt: string; subjectName: string; color: string; attachments: Attachment[] }
export interface Slot { id: string; dayOfWeek: number; startTime: string; endTime: string; room: string | null; subjectName: string; color: string; teacherName: string | null }
export interface ChildSummary {
  child: Child; period: { id: string; name: string } | null; generalAverage: number | null; scale: number; rank: number | null; classSize: number | null; classAverage: number | null;
  lastGrades: { subject: string; color: string; title: string; score: number | null; absent: boolean; maxScore: number; date: string }[];
  upcomingHomework: Homework[]; homeworkCount: number; absences30d: number; lates30d: number;
  fees: { totalDue: number; totalPaid: number; balance: number; overdue: number; currency: string };
  todayTimetable: Slot[]; notificationCount: number; alerts: { level: 'info' | 'warning' | 'danger'; message: string }[];
}
export interface Announcement { id: string; schoolId: string; title: string; body: string; pinned: boolean; publishedAt: string; isRead: boolean; authorName: string | null; targetType: string }
export interface Dashboard { children: ChildSummary[]; announcements: Announcement[]; unreadAnnouncements: number }
export interface Period { id: string; name: string; startDate: string; endDate: string; isClosed: boolean }
export interface ChildDetail extends Child { currentPeriodId: string | null; years: { id: string; label: string; isCurrent: boolean; periods: Period[] }[] }
export interface SubjectResult {
  classSubjectId: string; subjectName: string; subjectNameAr: string | null; subjectCode: string; color: string; coefficient: number; teacherName: string | null; average: number | null; classAverage: number | null;
  min: number | null; max: number | null; rank: number | null; comment: string | null;
  assessments: { id: string; title: string; type: string; date: string; maxScore: number; weight: number; score: number | null; absent: boolean; comment: string | null }[];
}
export interface Grades { periodId: string; periodName: string; className: string; scale: number; studentCount: number; classAverage: number | null; generalAverage: number | null; rank: number | null; generalComment: string | null; subjects: SubjectResult[] }
export interface AttendanceItem { id: string; date: string; session: string | null; type: 'ABSENCE' | 'RETARD'; minutesLate: number | null; justificationStatus: 'NONE' | 'PENDING' | 'ACCEPTED' | 'REJECTED'; justificationReason: string | null }
export interface Fees {
  totalDue: number; totalPaid: number; balance: number; overdue: number; currency: string;
  items: { id: string; label: string; amount: number; paid: number; remaining: number; dueDate: string; status: 'PAYE' | 'EN_RETARD' | 'PARTIEL' | 'A_VENIR' }[];
  payments: { id: string; amount: number; method: string; receiptNumber: string; paidAt: string; reference: string | null }[];
}
export interface Notification { id: string; studentId: string | null; type: string; title: string; body: string; readAt: string | null; createdAt: string; data: Record<string, string> | null }
export interface Conversation { id: string; studentId: string; studentName: string; subject: string; staffName: string; lastMessage: string; lastMessageAt: string; unread: number }
export interface Message { id: string; body: string; createdAt: string; senderName: string; mine: boolean }
export interface Contact { id: string; name: string; role: string; subjects: string[] }
