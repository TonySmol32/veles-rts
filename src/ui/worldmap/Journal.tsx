import { useEffect, useMemo, useState } from 'react';
import { Archive, BookOpen, ChevronDown, Check, Coins, Hammer, ScrollText, Swords } from 'lucide-react';
import { KIND_LABEL, WHO_LABEL, type JournalEntry, type JournalKind } from '../../game/journal';
import type { Sid } from '../../game/mapState';
import { _t } from '../../i18n';

/* =====================================================================
   ДНЕВНИК на карте земель (справа). Два раздела:
   • «Актуально» — что нам сказали в градах и что для этого нужно сделать (построить рынок, дать имя граду, ответить на угрозу…);
   • «Архив» — то, что уже сделано или решено.
   У каждой записи: град, заголовок, слова человека (как в диалоге) и пояснение «что это значит».
   Записи кладёт игра (game/journal.ts → JOURNAL_NOTES): добавить свою — одна строка в той таблице.
   ===================================================================== */
const SEEN_KEY = 'veles-journal-seen';
const readSeen = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]; } catch { return []; } };
const KIND_ICON: Record<JournalKind, typeof Hammer> = { build: Hammer, threat: Swords, info: ScrollText, quest: Coins };

export function Journal({ entries, names, hide }: { entries: JournalEntry[]; names: Record<Sid, string>; hide?: boolean }) {
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth > 1100);
  const [tab, setTab] = useState<'now' | 'arch'>('now');
  const [seen, setSeen] = useState<string[]>(readSeen);
  const [wide, setWide] = useState<string | null>(null);
  const now = useMemo(() => entries.filter(e => !e.done).reverse(), [entries]);
  const arch = useMemo(() => entries.filter(e => e.done).reverse(), [entries]);
  const fresh = now.filter(e => !seen.includes(e.id)).length;
  // открытый дневник = все записи прочитаны
  useEffect(() => {
    if (!open) return;
    const ids = entries.map(e => e.id);
    if (ids.every(id => seen.includes(id))) return;
    const all = Array.from(new Set([...seen, ...ids]));
    setSeen(all); try { localStorage.setItem(SEEN_KEY, JSON.stringify(all)); } catch { /* ignore */ }
  }, [open, entries, seen]);
  const list = tab === 'now' ? now : arch;
  const city = (e: JournalEntry) => (e.sid ? names[e.sid] : _t('Земли Велеса'));
  /** в тексте записи {city} — град, где её записали, {city2} — соседний град у рощи (s2) */
  const fill = (e: JournalEntry, t: string) => t.split('{city}').join(city(e)).split('{city2}').join(names.s2 ?? _t('Град у рощи'));
  return (
    <div data-ui className={`wm-ui wm-jr ${open ? 'open' : ''} ${hide ? 'hide' : ''}`}>
      <button className={`wm-jr-head ${fresh ? 'fresh' : ''}`} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <BookOpen size={18} />
        <span className="wm-jr-title"><b>{_t('Дневник')}</b><i>{now.length ? _t('Актуально: {0}', now.length) : _t('Пока всё спокойно')}{arch.length ? _t(' · в архиве: {0}', arch.length) : ''}</i></span>
        {fresh > 0 && <span className="wm-jr-new">{fresh}  {_t('нов.')}</span>}
        <ChevronDown size={18} className="wm-jr-chev" />
      </button>
      {open && (
        <div className="wm-jr-body">
          <div className="wm-jr-tabs">
            <button className={tab === 'now' ? 'on' : ''} onClick={() => setTab('now')}><ScrollText size={14} />  {_t('Актуально')} <span>{now.length}</span></button>
            <button className={tab === 'arch' ? 'on' : ''} onClick={() => setTab('arch')}><Archive size={14} />  {_t('Архив')} <span>{arch.length}</span></button>
          </div>
          <div className="wm-jr-list" onWheel={e => e.stopPropagation()}>
            {list.length === 0 && (
              <div className="wm-jr-empty">{tab === 'now' ? _t('Новых вестей нет. Когда в градах расскажут, что можно построить или что требуется, запись появится здесь.') : _t('Архив пуст: сюда попадают записи, которые уже выполнены.')}</div>
            )}
            {list.map(e => {
              const I = KIND_ICON[e.kind], isWide = wide === e.id;
              return (
                <article key={e.id} className={`wm-jr-e ${e.kind} ${e.done ? 'done' : ''} ${isWide ? 'wide' : ''}`} onClick={() => setWide(w => (w === e.id ? null : e.id))}>
                  <header>
                    <span className="wm-jr-ico"><I size={13} /></span>
                    <span className="wm-jr-city">{city(e)}</span>
                    <span className="wm-jr-kind">{KIND_LABEL[e.kind]}</span>
                    <span className="wm-jr-year">{_t('год')} {e.year}</span>
                  </header>
                  <h4>{fill(e, e.title)}</h4>
                  <blockquote><span>{WHO_LABEL[e.who]}</span>«{fill(e, e.said)}»</blockquote>
                  <p className="wm-jr-mean"><b>{_t('Что это значит')}</b>{fill(e, e.meaning)}</p>
                  {e.done && <footer><Check size={13} /> {e.doneNote ?? _t('Выполнено')}{e.doneYear ? _t(' · год {0}', e.doneYear) : ''}</footer>}
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
