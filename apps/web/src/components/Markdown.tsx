/** Rendu Markdown sûr (sans HTML brut) pour les leçons : titres, listes, citations, gras, italique, code, liens. */
import { Fragment, type ReactNode } from 'react';

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith('**')) out.push(<strong key={k} className="font-semibold text-slate-900">{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={k} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em]">{t.slice(1, -1)}</code>);
    else if (t.startsWith('[')) out.push(<a key={k} href={m[2]} target="_blank" rel="noreferrer noopener" className="font-medium text-brand-700 underline">{t.slice(1, t.indexOf(']'))}</a>);
    else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = l.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const cls = ['mt-6 text-xl font-semibold text-slate-900', 'mt-6 text-lg font-semibold text-slate-900', 'mt-4 font-semibold text-slate-800'][h[1].length - 1];
      blocks.push(h[1].length === 1 ? <h2 key={k++} className={cls}>{inline(h[2], k)}</h2> : h[1].length === 2 ? <h3 key={k++} className={cls}>{inline(h[2], k)}</h3> : <h4 key={k++} className={cls}>{inline(h[2], k)}</h4>);
      i++; continue;
    }
    if (/^>\s?/.test(l)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(<blockquote key={k++} className="my-3 rounded-r-lg border-l-4 border-brand-400 bg-brand-50/60 px-4 py-2 text-slate-700">{inline(q.join(' '), k)}</blockquote>);
      continue;
    }
    if (/^\s*[-*]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)) {
      const ordered = /^\s*\d+[.)]\s+/.test(l);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/).test(lines[i])) items.push(lines[i++].replace(/^\s*(?:[-*]|\d+[.)])\s+/, ''));
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={k++} className={`my-3 space-y-1 pl-6 ${ordered ? 'list-decimal' : 'list-disc'} marker:text-brand-600`}>{items.map((it, j) => <li key={j}>{inline(it, k * 100 + j)}</li>)}</Tag>);
      continue;
    }
    const p: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|>|\s*[-*]\s|\s*\d+[.)]\s)/.test(lines[i])) p.push(lines[i++]);
    blocks.push(<p key={k++} className="my-3 leading-relaxed">{p.map((x, j) => <Fragment key={j}>{j > 0 && <br />}{inline(x, k * 100 + j)}</Fragment>)}</p>);
  }
  return <div className="text-[15px] text-slate-700">{blocks}</div>;
}
