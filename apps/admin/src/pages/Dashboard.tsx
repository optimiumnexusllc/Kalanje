import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, CalendarCheck, CreditCard, GraduationCap, NotebookPen, School, Smartphone, UserCog, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { k, useTeaching } from '../lib/hooks';
import { fmtDate, fmtMoney } from '../lib/format';
import { Card, PageHeader, Spinner, Stat } from '../components/ui';
import type { AttendanceRow } from '../lib/types';

interface Overview {
  year: string | null; students: number; girls: number; teachers: number; classes: number; parents: number; parentsActivated: number;
  absences30d: number; lates30d: number; pendingJustifications: number; paymentsYear: number; paymentsCountYear: number;
  absencesByDay: { day: string; n: number }[];
}

function AbsenceChart({ data }: { data: { day: string; n: number }[] }) {
  const days: { day: string; n: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    days.push({ day: iso, n: data.find((x) => x.day === iso)?.n ?? 0 });
  }
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div>
      <div className="flex h-40 items-end gap-1">
        {days.map((d) => (
          <div key={d.day} className="group relative flex-1">
            <div className="rounded-t bg-brand-500/80 transition group-hover:bg-brand-700" style={{ height: `${(d.n / max) * 150 + (d.n ? 4 : 1)}px` }} />
            <div className="pointer-events-none absolute -top-8 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-xs text-white group-hover:block">
              {fmtDate(d.day, { day: 'numeric', month: 'short' })} : {d.n}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-slate-400"><span>{fmtDate(days[0].day, { day: 'numeric', month: 'short' })}</span><span>Aujourd’hui</span></div>
    </div>
  );
}

function AdminDashboard() {
  const { data, isLoading } = useQuery({ queryKey: k('overview'), queryFn: () => api.get<Overview>('/admin/stats/overview') });
  const pending = useQuery({ queryKey: k('attendance', 'pending'), queryFn: () => api.get<AttendanceRow[]>('/attendance?justification=PENDING') });
  if (isLoading || !data) return <Spinner />;
  const activation = data.parents ? Math.round((data.parentsActivated / data.parents) * 100) : 0;
  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={`Année scolaire ${data.year ?? '—'} · ${fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Élèves inscrits" value={data.students} hint={`${data.girls} filles · ${data.students - data.girls} garçons`} icon={<GraduationCap className="size-5" />} />
        <Stat label="Classes" value={data.classes} hint={`${data.teachers} enseignants`} icon={<School className="size-5" />} tone="green" />
        <Stat label="Comptes parents activés" value={`${activation} %`} hint={`${data.parentsActivated} sur ${data.parents} parents`} icon={<Smartphone className="size-5" />} tone="amber" />
        <Stat label="Encaissé cette année" value={fmtMoney(data.paymentsYear)} hint={`${data.paymentsCountYear} paiements`} icon={<CreditCard className="size-5" />} tone="green" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Absences sur les 30 derniers jours" className="lg:col-span-2">
          <div className="mb-4 flex gap-6 text-sm">
            <div><span className="text-2xl font-semibold">{data.absences30d}</span> <span className="text-slate-500">absences</span></div>
            <div><span className="text-2xl font-semibold">{data.lates30d}</span> <span className="text-slate-500">retards</span></div>
          </div>
          <AbsenceChart data={data.absencesByDay} />
        </Card>
        <Card title="À traiter" actions={<Link to="/appel" className="text-xs font-medium text-brand-600 hover:underline">Tout voir</Link>}>
          {data.pendingJustifications === 0 ? <p className="text-sm text-slate-500">Aucun justificatif en attente. 👍</p> : (
            <>
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-amber-700"><AlertTriangle className="size-4" />{data.pendingJustifications} justificatif(s) d’absence à valider</div>
              <ul className="space-y-2">
                {pending.data?.slice(0, 5).map((a) => (
                  <li key={a.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <div className="font-medium">{a.studentName} <span className="font-normal text-slate-500">· {a.className}</span></div>
                    <div className="text-xs text-slate-500">{fmtDate(a.date)} — « {a.justificationReason} »</div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { to: '/eleves', label: 'Inscrire un élève', icon: <GraduationCap className="size-5" /> },
          { to: '/annonces', label: 'Publier une annonce', icon: <Users className="size-5" /> },
          { to: '/frais', label: 'Enregistrer un paiement', icon: <CreditCard className="size-5" /> },
          { to: '/personnel', label: 'Ajouter un enseignant', icon: <UserCog className="size-5" /> },
        ].map((a) => (
          <Link key={a.to} to={a.to} className="card flex items-center gap-3 p-4 text-sm font-medium text-slate-700 transition hover:border-brand-500 hover:text-brand-700">
            <span className="rounded-lg bg-brand-50 p-2 text-brand-600">{a.icon}</span>{a.label}
          </Link>
        ))}
      </div>
    </>
  );
}

function TeacherDashboard() {
  const { user } = useAuth();
  const { data, isLoading } = useTeaching();
  return (
    <>
      <PageHeader title={`Bonjour ${user?.firstName}`} subtitle="Vos classes et matières pour l’année en cours" />
      {isLoading ? <Spinner /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data?.map((t) => (
            <div key={t.id} className="card overflow-hidden">
              <div className="h-1.5" style={{ background: t.color }} />
              <div className="p-5">
                <div className="text-lg font-semibold">{t.className}</div>
                <div className="text-sm text-slate-500">{t.subjectName} · coef. {t.coefficient}</div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link to={`/notes?cs=${t.id}`} className="btn-secondary text-xs"><NotebookPen className="size-3.5" />Notes</Link>
                  <Link to={`/appel?classId=${t.classId}`} className="btn-secondary text-xs"><CalendarCheck className="size-3.5" />Appel</Link>
                  <Link to={`/devoirs?cs=${t.id}`} className="btn-secondary text-xs"><BookOpen className="size-3.5" />Devoirs</Link>
                </div>
              </div>
            </div>
          ))}
          {!data?.length && <p className="text-sm text-slate-500">Aucune affectation pour le moment. Contactez l’administration.</p>}
        </div>
      )}
    </>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  return user?.role === 'TEACHER' ? <TeacherDashboard /> : <AdminDashboard />;
}
