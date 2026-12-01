// Aufgaben Kanban — React port of the Claude Design "Aufgaben Kanban.html" for a FileMaker web viewer (Apotheke file).
// Data: the web viewer formula replaces __KANBAN_DATA__ with base64(UTF-8) of five sections separated by \x1D —
//   tasks, staff (M_Nr, Kürzel, Vorname, Name, Aktiv, Therapeuten Nr), patients (rows \x1E, columns \x1F, ExecuteSQL),
//   today (YYYY-MM-DD), login (Patienten::Aktuelle Benutzernummer \x1F $$ICH \x1F $$ICH_NR).
// Writes: every change calls FileMaker script "Kanban: Ändern" with the task's full editable state as JSON.
// Header: "Taste: Menü" (Hauptmenü), "Taste: Liste" (Taskliste), "Taskliste: Ich bin" (sets $$ICH) — existing scripts;
// "Task hinzufügen" = the main menu's "Neue Aufgabe": same message to Oskar (path "karte", {act:"neu", text, arzt}) through
// "Kanban: Neue Aufgabe" → server → POST localhost:2000/api/admin/flight-deck/karte; Oskar's answer comes back through
// window.kanbanAnswer(nr, json) (Perform JavaScript in Web Viewer). The Consular then writes the task with all its fields.
// Every card is on screen: each column measures its cards (full / compact) and gives the most urgent ones the most room;
// the rest stack as strips, and below that as slivers.
const { useState, useEffect, useLayoutEffect, useRef } = React;

const [SEC, ROW, COLSEP] = [29, 30, 31].map(n => String.fromCharCode(n));   // computed at runtime: no control characters in the page source
const b64 = s => new TextDecoder('utf-8').decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)));
const rows = s => (s ? s.split(ROW).filter(r => r.length).map(r => r.split(COLSEP)) : []);
const iso = s => {
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0];
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); return m ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : null;
};

function load() {
  const parts = b64(window.KANBAN_RAW).split(SEC);
  const bad = parts.slice(0, 3).map((p, i) => p.trim() === '?' ? ['Aufgaben', 'Mitarbeiter', 'Patienten'][i] : null).filter(Boolean);
  const staff = rows(parts[1]).map(([id, k, vn, nn, aktiv, tnr]) => ({ id, k, name: [vn, nn].filter(Boolean).join(' '), on: /^ja$/i.test((aktiv || '').trim()), tnr: (tnr || '').trim() })).filter(s => s.k);
  const pats = rows(parts[2]).map(([id, nn, vn]) => ({ id, name: [nn, vn].filter(Boolean).join(' ') })).filter(p => p.name);
  const tasks = rows(parts[0]).map(([id, typ, task, pat, an, von, erst, orig, due, done, status, src]) => ({
    id, typ: typ || '', task: task || '', pat: pat || '', an: an || '', von: von || '',
    erst: iso(erst), orig: iso(orig), due: iso(due), done: iso(done), status: status || '', src: src || ''
  }));
  // "Ich bin": the person logged in (Anmeldung sets Patienten::Aktuelle Benutzernummer = Mitarbeiter::Therapeuten Nr);
  // a choice made with the buttons ($$ICH) holds as long as the same person stays logged in ($$ICH_NR).
  const [nr = '', ich = '', ichNr = ''] = (parts[4] || '').split(COLSEP).map(s => s.trim());
  const login = staff.find(s => s.on && s.tnr && s.tnr === nr);
  const me = ich && ichNr === nr && staff.some(s => s.on && s.k === ich) ? ich : login ? login.k : '';
  return { tasks, staff, pats, today: parts[3], me, error: bad.length ? 'ExecuteSQL lieferte einen Fehler für: ' + bad.join(', ') : '' };
}
const D = load();
const TODAY = D.today;
const STAFF = D.staff, BY_ID = Object.fromEntries(STAFF.map(s => [s.id, s]));
const ACTIVE = STAFF.filter(s => s.on);
const PATS = D.pats, PAT = Object.fromEntries(PATS.map(p => [p.id, p.name]));
const kz = id => (BY_ID[id] ? BY_ID[id].k : id || '—');
const nm = id => (BY_ID[id] ? BY_ID[id].name : id || '—');

const fm = (script, param) => { if (window.FileMaker) window.FileMaker.PerformScript(script, param); else console.log('FileMaker.PerformScript', script, param); };
// the deck's names for the people (Oskar's flight deck: Robert/Gaby/Anna/Marc ↔ RO/GO/AM/MI)
const DECK = { RO: 'Robert', GO: 'Gaby', AM: 'Anna', MI: 'Marc' };
const save = x => fm('Kanban: Ändern', JSON.stringify({ id: x.id, task: x.task, pat: x.pat, an: x.an, von: x.von, due: x.due || '', done: x.done || '', status: x.status }));
// state changes that move things run inside a view transition: cards glide to their new place
const vt = f => { if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(() => ReactDOM.flushSync(f)); else f(); };

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const dt = s => new Date(s + 'T12:00:00Z');
const dd = (a, b) => Math.round((dt(b) - dt(a)) / 864e5);
const add = (s, n) => { const d = dt(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const work = (s, n) => { let d = s; while (n > 0) { d = add(d, 1); const w = dt(d).getUTCDay(); if (w > 0 && w < 6) n--; } return d; };
const fmt = s => { if (!s) return '—'; const d = dt(s); return WD[d.getUTCDay()] + ' ' + String(d.getUTCDate()).padStart(2, '0') + '.' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.'; };
const sh = s => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' : '');
const rel = s => {
  const n = dd(TODAY, s);
  if (n === 0) return 'Heute'; if (n === 1) return 'Morgen'; if (n === 2) return 'Übermorgen'; if (n > 0 && n < 7) return WDL[dt(s).getUTCDay()];
  if (n > 0 && n % 7 === 0 && n <= 28) return 'In ' + ['', 'einer', 'zwei', 'drei', 'vier'][n / 7] + ' Woche' + (n > 7 ? 'n' : '');
  return n > 0 ? 'In ' + n + ' Tagen' : 'Vor ' + -n + ' Tagen';
};
const isDone = x => x.status === 'erledigt';
const late = x => !isDone(x) && x.due && x.due < TODAY;
// the chip = the task's source (Source_Line, e.g. "Befund vom 13.10.2026"), year shortened so it fits the chip
const tag = x => x.src.replace(/(\d{1,2}\.\d{1,2}\.)\d{2}(\d{2})\b/g, '$1$2');
const patName = x => (x.pat ? PAT[x.pat] || 'P_Nr ' + x.pat : 'Praxis Bernoulli');
// where a card can be planned to: keep its date, the next two working days, in one, two and four weeks
const dateChoices = x => {
  const c = !isDone(x) && x.due && x.due > TODAY ? [{ d: x.due, t: 'Datum behalten' }] : [];
  [work(TODAY, 1), work(TODAY, 2), add(TODAY, 7), add(TODAY, 14), add(TODAY, 28)].forEach(d => { if (!c.some(o => o.d === d)) c.push({ d, t: rel(d) }); });
  return c;
};

const COLS = [{ k: 'nd-me', t: 'Geplant', w: 'Ich', c: 'grn' }, { k: 'nd-ot', t: 'Geplant', w: 'Andere', c: 'grn' }, { k: 'du-me', t: 'Fällig', w: 'Ich', c: 'org' },
  { k: 'du-ot', t: 'Fällig', w: 'Andere', c: 'org' }, { k: 'done', t: 'Erledigt', w: 'Alle', c: 'blu' }];
const colOf = (x, me) => (isDone(x) ? 'done' : (x.due && x.due <= TODAY ? 'du' : 'nd') + '-' + (x.an === me ? 'me' : 'ot'));
const NAV = { Hauptmenü: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', Taskliste: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' };

function useNarrow() {
  const q = '(max-width: 600px)';
  const [n, setN] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q), f = () => setN(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return n;
}

// ---- timeline: one scale for every card — today in the middle, ±6 weeks, near days wide, far days compressed (log)
const RANGE = 42, KS = 5, LG = Math.log1p(RANGE / KS), TICKS = [-28, -14, -7, 7, 14, 28];
const xOf = d => 50 + Math.sign(d) * Math.min(1, Math.log1p(Math.abs(d) / KS) / LG) * 50;
const dOf = p => { const a = Math.min(1, Math.abs(p - 50) / 50); return Math.sign(p - 50) * Math.round(KS * Math.expm1(a * LG)); };
const X = s => xOf(dd(TODAY, s));
let scrubbing = false;   // a due marker is being dragged: the card must not start its own drag

// labels under the timeline sit under their own marker; where two would overlap they are pushed apart (1D layout),
// and if the row is too full the least important (erstellt → ursprünglich) gives way
const PRIO = { du: 0, dn: 0, og: 1, er: 2 };
function placeLabels(items, W, gap = 6) {
  let xs = items.slice().sort((a, b) => a.c - b.c);
  while (xs.length > 1 && xs.reduce((t, l) => t + l.w + gap, -gap) > W) { const drop = xs.reduce((m, l) => (PRIO[l.k] > PRIO[m.k] ? l : m)); xs = xs.filter(l => l !== drop); }
  xs.forEach(l => { l.x = Math.max(0, Math.min(W - l.w, l.c - l.w / 2)); });
  for (let i = 1; i < xs.length; i++) xs[i].x = Math.max(xs[i].x, xs[i - 1].x + xs[i - 1].w + gap);
  for (let i = xs.length - 1; i >= 0; i--) { if (i === xs.length - 1) xs[i].x = Math.min(xs[i].x, W - xs[i].w); else xs[i].x = Math.min(xs[i].x, xs[i + 1].x - gap - xs[i].w); xs[i].x = Math.max(0, xs[i].x); }
  return Object.fromEntries(xs.map(l => [l.k, l.x]));
}

function Track({ x, onDue, sm, onDueClick }) {
  const ref = useRef(null), lref = useRef(null), [tmp, setTmp] = useState(null), [pos, setPos] = useState(null);
  const done = isDone(x), due = tmp || x.due, can = !done && !!onDue;
  const L = s => X(s) + '%';
  const seg = (a, b, k) => a && b && b > a && <i className={k} style={{ left: L(a), width: (X(b) - X(a)) + '%' }} />;
  const from = [x.erst, x.orig, due, x.done].filter(Boolean).sort()[0];
  const at = e => { const r = ref.current.getBoundingClientRect(); return add(TODAY, Math.max(0, Math.min(RANGE, dOf((e.clientX - r.left) / r.width * 100)))); };
  const grab = e => { if (!can) return; e.preventDefault(); e.stopPropagation(); scrubbing = true; ref.current.setPointerCapture(e.pointerId); setTmp(x.due && x.due >= TODAY ? x.due : TODAY); };
  const move = e => { if (tmp !== null) setTmp(at(e)); };
  const up = () => { scrubbing = false; if (tmp === null) return; const v = tmp; setTmp(null); if (v !== x.due) onDue(v); };
  const key = e => {
    const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!can || !k) return; e.preventDefault();
    const v = add(x.due && x.due > TODAY ? x.due : TODAY, k * (e.shiftKey ? 7 : 1)); onDue(v < TODAY ? TODAY : v);
  };
  const lt = late({ ...x, due }), n = due ? dd(due, TODAY) : 0;
  const labels = sm ? [] : [
    x.erst && x.erst !== due && x.erst !== x.done && { k: 'er', d: x.erst, t: sh(x.erst), title: 'Erstellt ' + fmt(x.erst) },
    x.orig && x.orig !== due && { k: 'og', d: x.orig, t: sh(x.orig), title: 'Ursprünglich fällig ' + fmt(x.orig) },
    done ? { k: 'dn', d: x.done, t: '✓ ' + sh(x.done), title: 'Erledigt ' + fmt(x.done) }
      : { k: 'du', d: due || TODAY, t: due ? sh(due) + (lt ? ' +' + n + 'T' : '') : 'ohne Datum', title: 'Fälligkeit ändern' },
  ].filter(Boolean);
  const lkey = labels.map(l => l.k + l.d + l.t).join('|');
  useLayoutEffect(() => {
    if (sm || !lref.current) return;
    const lay = () => {
      const W = lref.current.clientWidth, spans = [...lref.current.children];
      const items = labels.map((l, i) => ({ k: l.k, c: X(l.d) / 100 * W, w: spans[i] ? spans[i].offsetWidth : 40 }));
      const p = placeLabels(items, W), key = JSON.stringify(p);
      setPos(o => (JSON.stringify(o) === key ? o : p));
    };
    lay();
    const ro = new ResizeObserver(lay); ro.observe(lref.current); return () => ro.disconnect();
  }, [lkey, sm]);
  const track = <div ref={ref} className={'tr' + (sm ? ' sm' : '') + (tmp !== null ? ' on' : '')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
    <i className="ax" />{TICKS.map(t => <i key={t} className="tk" style={{ left: xOf(t) + '%' }} />)}
    {done ? seg(from, x.done, 'sb') : <React.Fragment>{seg(from, due, 'sg')}{x.orig && due && seg(x.orig, due, 'sf')}{due && seg(due, TODAY, 'sl')}</React.Fragment>}
    {x.erst && <b className="er" style={{ left: L(x.erst) }} title={'Erstellt ' + fmt(x.erst)} />}
    {x.orig && x.orig !== due && <b className="og" style={{ left: L(x.orig) }} title={'Ursprünglich fällig ' + fmt(x.orig)} />}
    {!done && <b className="td" style={{ left: '50%' }} title={'Heute ' + fmt(TODAY)} />}
    {(due || can) && <b className={'du' + (late({ ...x, due }) ? ' lt' : '') + (can ? ' g' : '')} style={{ left: L(due || TODAY) }} tabIndex={can ? 0 : undefined} role={can ? 'slider' : undefined}
      aria-valuetext={fmt(due)} title={'Fällig ' + fmt(due) + (can ? ' · ziehen oder ← → zum Verschieben' : '')} onPointerDown={grab} onKeyDown={key} />}
    {done && <b className="dn" style={{ left: L(x.done) }} title={'Erledigt ' + fmt(x.done)} />}
    {tmp !== null && <span className="lb" style={{ left: L(tmp) }}>{fmt(tmp)} · {rel(tmp)}</span>}
  </div>;
  if (sm) return track;
  return <React.Fragment>{track}
    <div className="tl" ref={lref}>{labels.map(l => <span key={l.k} className={l.k + (l.k === 'du' && lt ? ' r' : '') + (l.k === 'du' && onDueClick ? ' e' : '')}
      style={pos && pos[l.k] != null ? { left: pos[l.k] } : { visibility: 'hidden' }} title={l.title}
      onClick={l.k === 'du' && onDueClick ? onDueClick : undefined}>{l.t}</span>)}</div></React.Fragment>;
}

// ---- card: full (everything, editable) or compact (who, date, patient + task in two lines, slim timeline)
function Card({ x, me, lv, drag, onDrag, onEnd, onEdit, onDue, onMove, onOpen, onFold, forced, meas, style }) {
  const [ed, setEd] = useState(null), [q, setQ] = useState(''), [hi, setHi] = useState(0), pref = useRef(null);
  const lt = late(x), n = x.due ? dd(x.due, TODAY) : 0;
  useEffect(() => {   // the task text just opened: caret at its end
    if (ed !== 'txt' || !pref.current) return;
    const el = pref.current, r = document.createRange(); el.focus(); r.selectNodeContents(el); r.collapse(false);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }, [ed]);
  const cls = 'cd ' + lv + (lt ? ' lt' : '') + (drag === x.id ? ' dg' : '') + (ed ? ' ed' : '') + (x.neu ? ' neu' + (x.fehler ? ' err' : '') : '');
  const dnd = meas ? {} : { draggable: !ed, onDragStart: e => onDrag(e, x.id), onDragEnd: onEnd };
  if (lv === 'mid') return <div className={cls} style={style} {...dnd} onClick={e => { if (!e.target.closest('.tr')) onOpen(); }} title="Karte öffnen">
    <div className="c1"><span>{kz(x.von)} → {kz(x.an)}</span><span className={lt ? 'r' : ''}>{isDone(x) ? '✓ ' + fmt(x.done) : fmt(x.due) + (lt ? ' +' + n + 'T' : '')}</span></div>
    <p className="mp"><b>{patName(x)}</b> {x.task}</p>
    <Track x={x} onDue={onDue} sm />
  </div>;
  const qq = q.trim().toLowerCase();
  const hits = qq ? PATS.filter(p => { const l = p.name.toLowerCase(); return qq.split(/\s+/).every(w => l.includes(w)); }).slice(0, 8) : [];
  const close = () => { setEd(null); setQ(''); setHi(0); };
  const pick = p => { close(); if (p.id !== x.pat) onEdit(x.id, { pat: p.id }); };
  const mark = name => { const w = qq.split(/\s+/)[0], i = name.toLowerCase().indexOf(w); return w && i >= 0 ? <React.Fragment>{name.slice(0, i)}<b>{name.slice(i, i + w.length)}</b>{name.slice(i + w.length)}</React.Fragment> : name; };
  const txt = ed === 'txt' ? {
    ref: pref, className: 'e op', contentEditable: true, suppressContentEditableWarning: true, spellCheck: false,
    onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } else if (e.key === 'Escape') { e.currentTarget.textContent = x.task; e.currentTarget.blur(); } },
    onBlur: e => { setEd(null); const v = e.currentTarget.textContent.trim(); if (v && v !== x.task.trim()) onEdit(x.id, { task: v }); }
  } : { className: 'e c3', title: meas || x.neu ? undefined : 'Ganzen Text zeigen und bearbeiten', onClick: meas || x.neu ? undefined : () => setEd('txt') };
  return <div className={cls} style={style} {...dnd}>
    {ed && ed !== 'txt' && ed !== 'pat' && <div className="bk" onClick={close} />}
    <div className="c1">
      <span className="an"><button className="e" title={'Zugewiesen von ' + nm(x.von) + ' an ' + nm(x.an) + ' · ändern'} onClick={() => setEd(ed === 'an' ? null : 'an')}>{kz(x.von)} → {kz(x.an)} <u>▾</u></button>
        {ed === 'an' && <div className="pop">{ACTIVE.map(s => <button key={s.id} className={s.id === x.an ? 'on' : ''} onClick={() => { close(); if (s.id !== x.an) onEdit(x.id, { an: s.id, von: me }, true); }}><i>{s.k}</i>{s.name}</button>)}</div>}</span>
      <span className="an"><button className="mv" title="In eine andere Spalte verschieben" onClick={() => setEd(ed === 'mv' ? null : 'mv')}>Verschieben ▾</button>
        {ed === 'mv' && <div className="pop">{COLS.map(c => <button key={c.k} onClick={() => { close(); onMove(x.id, c.k); }}>{c.t} · {c.w}</button>)}</div>}</span>
      {x.neu ? <em title={x.fehler || undefined}>{x.fehler ? 'Nicht angekommen' : x.wartet ? 'Consular füllt aus …' : 'Wird gesendet …'}</em>
        : x.src && <em title={x.src}>{tag(x)}</em>}
    </div>
    {ed === 'pat'
      ? <div className="pw"><input autoFocus value={q} spellCheck={false} placeholder="Patient suchen (Name Vorname)" onChange={e => { setQ(e.target.value); setHi(0); }}
          onBlur={() => setTimeout(close, 120)} onKeyDown={e => {
            if (e.key === 'ArrowDown' && hits.length) { e.preventDefault(); setHi(h => Math.min(h + 1, hits.length - 1)); }
            else if (e.key === 'ArrowUp' && hits.length) { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (hits[hi]) pick(hits[hi]); else close(); }
            else if (e.key === 'Escape') close();
          }} />
        {(hits.length > 0 || x.pat) && <div className="pop">
          {hits.map((p, i) => <button key={p.id} className={i === hi ? 'hi' : ''} onMouseEnter={() => setHi(i)} onMouseDown={e => { e.preventDefault(); pick(p); }}>{mark(p.name)}<small>P_Nr {p.id}</small></button>)}
          {x.pat && <button onMouseDown={e => { e.preventDefault(); close(); onEdit(x.id, { pat: '' }); }}><small>Kein Patient · Aufgabe der Praxis</small></button>}
        </div>}</div>
      : <h3 className="e" title={x.pat ? 'Patient ändern' : 'Kein Patient · Aufgabe der Praxis · Patient zuweisen'} onClick={() => { setQ(''); setHi(0); setEd('pat'); }}>{patName(x)}</h3>}
    <p {...txt}>{x.task}</p>
    <Track x={x} onDue={onDue} onDueClick={meas || x.neu ? null : () => setEd('due')} />
    {ed === 'due' && <div className="ds"><input type="date" className="di" autoFocus defaultValue={x.due || TODAY} onChange={e => { if (e.target.value) onDue(e.target.value); }}
      onBlur={close} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') close(); }} /></div>}
    {forced && <button className="cl" title="Karte einklappen" onClick={onFold}>▴</button>}
  </div>;
}

// ---- fit: every card on screen. Start all as strips; open the most urgent to compact cards, then to full cards, while
// the column still has room; if even strips overflow, the bottom ones shrink to slivers.
const isS = l => l === 'stp' || l === 'mic';
const gapOf = (l, p) => (p == null ? 0 : isS(l) && isS(p) ? -1 : 8);
function fit(list, hs, H, force) {
  const lv = list.map(x => force[x.id] || 'stp');
  if (!H) return lv;
  const h = (x, l) => (l === 'stp' ? 32 : l === 'mic' ? 20 : hs[x.id + l] || (l === 'full' ? 170 : 76));
  const tot = () => lv.reduce((t, l, i) => t + h(list[i], l) + gapOf(l, i ? lv[i - 1] : null), 0);
  if (tot() > H) { for (let i = list.length - 1; i >= 0 && tot() > H; i--) if (!force[list[i].id]) lv[i] = 'mic'; return lv; }
  for (const [a, b] of [['stp', 'mid'], ['mid', 'full']])
    for (let i = 0; i < list.length; i++) { if (force[list[i].id] || lv[i] !== a) continue; lv[i] = b; if (tot() > H) { lv[i] = a; break; } }
  return lv;
}

// ---- drop zones: Geplant asks for a date (and in "Andere" for a person × date), Fällig · Andere asks for a person
function Zones({ c, x, others, zone, setZone, onDrop }) {
  const acts = {};
  const Z = (key, act, kids, cls) => { acts[key] = act; return <div key={key} className={'z' + (zone === key ? ' on' : '') + (cls ? ' ' + cls : '')}
    onDragOver={e => { e.preventDefault(); if (zone !== key) setZone(key); }}>{kids}</div>; };
  const plan = c.k.startsWith('nd'), ot = c.k.endsWith('ot');
  if (!plan && !(ot && others.length > 1)) return null;
  // the overlay owns the drop: what is highlighted is what happens, also between the cells; nothing highlighted → no move
  const own = { onDragOver: e => { e.preventDefault(); e.stopPropagation(); }, onDrop: e => { e.preventDefault(); e.stopPropagation(); (acts[zone] || onDrop.none)(); } };
  if (!plan) return <div className="az" {...own}>{others.map(s => Z(s.id, () => onDrop(s.id, null), <React.Fragment><span className="l">Zuweisen an</span>{s.name}</React.Fragment>))}</div>;
  const ds = dateChoices(x), when = o => <React.Fragment><span className="l">{o.t}</span><b>{fmt(o.d)}</b></React.Fragment>;
  if (!ot || others.length === 1) return <div className="az" {...own}>{ds.map(o => Z(o.d, () => onDrop(ot ? others[0].id : null, o.d), when(o)))}</div>;
  return <div className="az mx" style={{ '--n': others.length }} {...own}>
    <span />{others.map(s => <span key={s.id} className="h" title={s.name}>{s.k}<small>{s.name.split(' ')[0]}</small></span>)}
    {ds.map(o => <React.Fragment key={o.d}><span className="rl">{when(o)}</span>
      {others.map(s => Z(s.id + o.d, () => onDrop(s.id, o.d), <span className="l">{zone === s.id + o.d ? s.k + ' · ' + sh(o.d) : s.k}</span>))}</React.Fragment>)}
  </div>;
}

function Column({ c, list, me, others, tab, drag, over, src, zone, setZone, setOver, onDropCol, onZone, force, setForce, card }) {
  const cbRef = useRef(null), msRef = useRef(null), [H, setH] = useState(0), [hs, setHs] = useState({});
  const sig = list.map(x => [x.id, x.task, x.pat, x.an, x.von, x.due, x.done, x.orig].join('~')).join('|');
  useLayoutEffect(() => {
    const cb = cbRef.current, ms = msRef.current;
    const measure = () => {
      const st = getComputedStyle(cb);
      setH(cb.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom));
      const m = {}; for (const el of ms.children) m[el.dataset.k] = el.offsetHeight;
      setHs(o => (Object.keys(m).length === Object.keys(o).length && Object.keys(m).every(k => o[k] === m[k]) ? o : m));
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(cb); ro.observe(ms);
    return () => ro.disconnect();
  }, [sig]);
  const lv = fit(list, hs, H, force), nl = list.filter(late).length, anyShut = lv.some(l => l !== 'full'), anyForced = list.some(x => force[x.id]);
  const setAll = v => vt(() => setForce(f => { const n = { ...f }; list.forEach(x => { if (v) n[x.id] = v; else delete n[x.id]; }); return n; }));
  const dragged = drag != null && over === c.k && src !== c.k;
  return <div className={'col ' + c.c + (dragged ? ' ov' : '') + (tab === c.k ? ' act' : '')}
    onDragOver={e => { e.preventDefault(); if (over !== c.k) { setOver(c.k); setZone(null); } }} onDrop={e => { e.preventDefault(); onDropCol(c.k); }}>
    <div className="ch"><i>{String(list.length).padStart(2, '0')}</i>
      <h2>{c.t}<small>{c.w}{nl > 0 && <b><span className="sep"> · </span>{nl} überfällig</b>}</small></h2>
      {(anyShut || anyForced) && <button className="mb" title={anyShut ? 'Alle Karten öffnen' : 'Karten wieder einpassen'} onClick={() => setAll(anyShut ? 'full' : null)}>{anyShut ? '+' : '–'}</button>}</div>
    <div className="bd">
      <div className="cb" ref={cbRef}>
        {list.length === 0 && <div className="em"><span className="l">Keine Aufgaben</span></div>}
        {list.map((x, i) => {
          const l = lv[i], style = { marginTop: gapOf(l, i ? lv[i - 1] : null), viewTransitionName: 'k' + x.id };
          if (!isS(l)) return card(x, l, style, !!force[x.id]);
          return <div key={x.id} className={l + (late(x) ? ' lt' : '') + (i && isS(lv[i - 1]) ? ' st' : '') + (drag === x.id ? ' dg' : '')} style={style} draggable
            onDragStart={e => card.drag(e, x.id)} onDragEnd={card.end} onClick={() => vt(() => setForce(f => ({ ...f, [x.id]: 'full' })))} title={patName(x) + ' · ' + x.task}>
            <s><small>{fmt(x.done || x.due).slice(0, 3)}</small>{sh(x.done || x.due)}</s><span>{x.task}{x.pat ? ' · ' + patName(x) : ''}</span><i className={'in' + (x.an === me ? ' me' : '')}>{kz(x.an)}</i>{l === 'stp' && <u>▾</u>}</div>;
        })}
      </div>
      <div className="ms" aria-hidden="true"><div ref={msRef}>{list.flatMap(x => ['full', 'mid'].map(l => <div key={x.id + l} data-k={x.id + l}>{card(x, l, null, false, true)}</div>))}</div></div>
      {dragged && <Zones c={c} x={card.task(drag)} others={others} zone={zone} setZone={setZone} onDrop={onZone} />}
    </div>
  </div>;
}

function App() {
  const [tasks, setTasks] = useState(D.tasks), tRef = useRef(tasks); tRef.current = tasks;
  const [meK, setMeK] = useState(D.me);
  const me = (STAFF.find(s => s.k === meK) || {}).id || '';
  const [drag, setDrag] = useState(null), [over, setOver] = useState(null), [zone, setZone] = useState(null), [force, setForce] = useState({});
  const narrow = useNarrow(), [tab, setTab] = useState('du-me');
  const others = ACTIVE.filter(s => s.id !== me);
  const update = (id, f, anim) => {
    const x = tRef.current.find(t => t.id === id); if (!x || x.neu) return;
    const y = f({ ...x }); save(y);
    const run = () => setTasks(ts => ts.map(t => (t.id === id ? y : t)));
    if (anim) vt(run); else run();
  };
  const move = (id, col, whoId, due) => update(id, y => {
    if (col === 'done') { y.status = 'erledigt'; y.done = y.done || TODAY; return y; }
    y.status = 'offen'; y.done = null;
    if (col.startsWith('du')) { if (!y.due || y.due > TODAY) y.due = TODAY; }
    else y.due = due || (y.due && y.due > TODAY ? y.due : work(TODAY, 1));
    const an = col.endsWith('me') ? me : (whoId || (y.an !== me ? y.an : (others[0] || {}).id || y.an));
    if (an !== y.an) { y.von = me; y.an = an; }
    return y;
  }, true);
  const edit = (id, p, anim) => update(id, y => ({ ...y, ...p }), anim);
  const end = () => { setDrag(null); setOver(null); setZone(null); };
  const onDrag = (e, id) => {
    if (scrubbing) { e.preventDefault(); return; }
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(id)); setDrag(id);
  };
  const setMe = k => { vt(() => setMeK(k)); fm('Taskliste: Ich bin', k); };
  const [neu, setNeu] = useState(''), seq = useRef(0);
  // Oskar's answer to a new task: ok → the Consular is filling it in; otherwise the card says what went wrong
  useEffect(() => {
    window.kanbanAnswer = (nr, t) => {
      let a; try { a = JSON.parse(t); } catch { a = { ok: false, error: t || 'Oskar antwortet nicht' }; }
      setTasks(ts => ts.map(x => (x.nr === String(nr) ? { ...x, wartet: !!a.ok, fehler: a.ok ? '' : String(a.error || 'Oskar antwortet nicht') } : x)));
    };
    return () => { delete window.kanbanAnswer; };
  }, []);
  const addTask = e => {
    e.preventDefault(); const t = neu.trim(); if (!t) return; setNeu('');
    const nr = String(++seq.current);
    vt(() => setTasks(ts => [{ id: 'neu' + nr, nr, neu: true, typ: 'Neu', task: t, pat: '', an: me, von: me, erst: TODAY, orig: null, due: null, done: null, status: 'offen', src: '' }, ...ts]));
    fm('Kanban: Neue Aufgabe', 'karte\n' + nr + '\n' + JSON.stringify({ act: 'neu', text: t, arzt: DECK[meK] }));
  };
  const lists = Object.fromEntries(COLS.map(c => [c.k, tasks.filter(x => colOf(x, me) === c.k)
    .sort((a, b) => c.k === 'done' ? ((b.done || '') > (a.done || '') ? 1 : -1) : ((a.due || '9') > (b.due || '9') ? 1 : (a.due || '9') < (b.due || '9') ? -1 : a.id - b.id))]));
  const dt0 = drag != null ? tasks.find(t => t.id === drag) : null, src = dt0 ? colOf(dt0, me) : null;
  const card = (x, lv, style, forced, meas) => <Card key={x.id} x={x} me={me} lv={lv} drag={drag} onDrag={onDrag} onEnd={end} onEdit={edit} onMove={move}
    onDue={meas ? null : d => edit(x.id, { due: d }, true)} onOpen={() => vt(() => setForce(f => ({ ...f, [x.id]: 'full' })))}
    onFold={() => vt(() => setForce(f => ({ ...f, [x.id]: 'stp' })))} forced={forced} meas={meas} style={style} />;
  card.drag = onDrag; card.end = end; card.task = id => tasks.find(t => t.id === id);
  return <React.Fragment>
    <div className="tb"><div className="lf"><div className="nv">
      <button onClick={() => fm('Taste: Menü', '')}><svg viewBox="0 0 24 24"><path d={NAV.Hauptmenü} /></svg><span>Hauptmenü</span></button>
      <button onClick={() => fm('Taste: Liste', '')}><svg viewBox="0 0 24 24"><path d={NAV.Taskliste} /></svg><span>Taskliste</span></button></div>
      <b><span>Task-Management:</span> Kanban</b></div>
      <span className="gp"><span className="l">Ich bin</span>
        <div className="who">{ACTIVE.map(s => <button key={s.id} className={s.k === meK ? 'on' : ''} title={s.name} onClick={() => setMe(s.k)}>{s.k}</button>)}</div></span>
      <form className="add" onSubmit={addTask}><label className="l" htmlFor="neu">Task hinzufügen</label>
        <input id="neu" value={neu} onChange={e => setNeu(e.target.value)} spellCheck={false} autoComplete="off" placeholder="Hinschreiben und Enter, der Consular füllt Patient, Wer und Fälligkeit aus" />
        <button type="submit" disabled={!neu.trim()} title="Hinzufügen (Enter)">↵</button></form>
      <span className="l rt">{fmt(TODAY)}{TODAY.slice(0, 4)}</span></div>
    {D.error ? <div className="err">{D.error}</div> : <div />}
    {narrow && <div className="tabs">{COLS.map(c => <button key={c.k} className={c.c + (tab === c.k ? ' on' : '')} onClick={() => setTab(c.k)}>
      <i>{String(lists[c.k].length).padStart(2, '0')}</i>{c.t}<small>{c.w}</small></button>)}</div>}
    <div className="board">{COLS.map(c => <Column key={c.k} c={c} list={lists[c.k]} me={me} others={others} tab={tab} drag={drag} over={over} src={src}
      zone={zone} setZone={setZone} setOver={setOver} force={force} setForce={setForce} card={card}
      onDropCol={k => { if (drag != null && src !== k) move(drag, k); end(); }} onZone={Object.assign((who, due) => { move(drag, c.k, who, due); end(); }, { none: end })} />)}</div>
  </React.Fragment>;
}
ReactDOM.createRoot(document.getElementById('root')).render(<App />);
