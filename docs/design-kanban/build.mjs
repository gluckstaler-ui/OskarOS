// Builds the Kanban web viewer formula and the FileMaker script pieces that go with it.
//   node build.mjs  → webviewer-calc.txt (paste into the Kanban layout's web viewer), preview.html + preview-gz.html
//                     (sample data, plain and as FileMaker loads it), *-steps.xml (XMSS script steps to paste)
// The app (React JSX + CSS) is minified, gzipped and base64'd into a tiny bootstrap page that inflates it in the browser
// (DecompressionStream) — so the 30'000-character limit of a FileMaker formula holds the page with room to spare.
import { readFileSync, writeFileSync } from 'fs';
import { gzipSync } from 'zlib';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const esbuild = require('/Users/ralphlengler/OskarOS/oskar-prototype/node_modules/esbuild');

const js = esbuild.transformSync(readFileSync('kanban.jsx', 'utf8'), { loader: 'jsx', minify: true, target: 'safari16' }).code;
const css = esbuild.transformSync(readFileSync('kanban.css', 'utf8'), { loader: 'css', minify: true, target: 'safari16' }).code;
const HEAD = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aufgaben Kanban</title>`
  + `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@300;400;500;600&display=swap" rel="stylesheet">`
  + `<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"></script>`
  + `<script src="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"></script>`;
// plain page (for reading / debugging)
const plain = raw => `${HEAD}<style>${css}</style></head><body><div id="root"></div><script>window.KANBAN_RAW="${raw}";</script><script>${js}</script></body></html>`;
// FileMaker page: app = gzip(JSON [css, js]) in base64, inflated and mounted on load
const app = gzipSync(Buffer.from(JSON.stringify([css, js]), 'utf8'), { level: 9 }).toString('base64');
const boot = raw => `${HEAD}</head><body><div id="root"></div><script>window.KANBAN_RAW="${raw}";`
  + `new Response(new Blob([Uint8Array.from(atob("${app}"),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).json()`
  + `.then(([c,j])=>{const s=document.createElement("style");s.textContent=c;document.head.append(s);const t=document.createElement("script");t.textContent=j;document.body.append(t)})</script></body></html>`;

// ---- sample data in the FileMaker wire format (ExecuteSQL rows), shaped like the real board: most tasks were
// created by the Consular's import today, due dates spread from six weeks overdue to four weeks ahead
const C = '\x1F', R = '\x1E', S = '\x1D';
const staff = [['1', 'RO', 'Robert', 'Oppliger', 'Ja', '1'], ['2', 'GO', 'Gaby', 'Oppliger', 'Ja', '2'], ['3', 'MI', 'Marc', 'Isler', 'Ja', '3'],
  ['4', 'AM', 'Anna', 'Malfatti', 'Ja', '4'], ['5', 'CO', 'Oskar', 'Consular', '', '']];
const pats = ['Balsamo Marina', 'Matthieu Simone', 'Christen Manuela', 'Geiser Thomas', 'Schwager Christoph', 'Greber Nicole', 'Veraguth Menga', 'Specker Pascal',
  'Lengler Silke', 'Mahar Germaine', 'Hess Roman', 'Perels David', 'Syvertsen Evy', 'Belal Jamila', 'Papp Marianne', 'Almea Magdalena', 'Lechthaler Maria Ottilia',
  'Machado Moreno Tiago Filipe', 'Weidmann Afra', 'Minardi Erich', 'Fässler Monica', 'Escobar Marichal Lupe Maria', 'Steiger Rudolf', 'Zimmerli Hans Rudolf', 'Weber Daniel']
  .map((n, i) => [String(1000 + i), n.split(' ')[0], n.split(' ').slice(1).join(' ')]);
const K = Object.fromEntries(staff.map(s => [s[1], s[0]])), P = n => String(1000 + pats.findIndex(p => p[1] === n));
const d = s => (s ? '2026-' + s : '');
const T = (id, typ, task, pat, an, von, erst, orig, due, done) => [id, typ, task, pat ? P(pat) : '', K[an], K[von], d(erst), d(orig), d(due), d(done), done ? 'erledigt' : 'offen', id % 7 === 3 ? 'Google Tasks' : ['Befund', 'Verlauf', 'Mail', 'Sprachnachricht', 'EKG', 'Röntgen'][id % 6] + ' vom ' + erst.slice(3) + '.' + erst.slice(0, 2) + '.2026'];
const tasks = [   // created from its source (a few days ago), due spread from 6 weeks overdue to 4 weeks ahead, some postponed, some done
  T(1, 'Gauge', 'Herrn Machado Moreno bei der Neurologie anmelden: Abklärung der Synkopen und Präsynkopen (Verlauf 13.10.). Zuweisung schreiben und ihm den Termin mitteilen.', 'Machado', 'AM', 'AM', '10-13', '10-20', '11-06'),
  T(2, 'Liste', 'Frau Weidmann heute Morgen im Heim besuchen: Atmung und Sättigung kontrollieren und Co-Amoxicillin beginnen (CRP 108, Verdacht auf Pneumonie).', 'Weidmann', 'AM', 'CO', '11-19', '11-20', '11-20'),
  T(3, 'Liste', 'Herrn Minardi 35 Ketalgin per Post schicken: Er kann erst nächste Woche in die Praxis kommen.', 'Minardi', 'MI', 'CO', '11-18', '11-19', '11-19'),
  T(4, 'Liste', 'Rezept für Frau Papp ausstellen und der Spitex ZüriCare schicken (pflege@zuricare.ch): Truxal 15 mg, Metformin 1000 mg, Quetiapin 25 mg.', 'Papp', 'GO', 'CO', '11-17', '11-18', '11-20'),
  T(5, 'Liste', 'Neues Ritalin-Dauerrezept für Frau Hofmann an die Rex Apotheke Kloten schicken (rexapokloten@ovan.ch), falls die fraktionierte Abgabe weiterlaufen soll. Das alte lief am 31.10. ab.', 'Lengler', 'GO', 'CO', '11-03', '11-10', '11-17'),
  T(6, 'Rückruf', 'Rückruf wegen MRI-Termin, vor 12 Uhr', 'Geiser', 'RO', 'GO', '11-18', '11-20', '11-20'),
  T(7, 'Rezept', 'Kapanol-Dauerrezept erneuern', 'Christen', 'RO', 'MI', '11-10', '11-12', '11-17'),
  T(8, 'Liste', 'Frau Fässler zur Blutentnahme aufbieten oder die Spitex damit beauftragen: CRP (war 34), Kalium (war 3.2), Magnesium und Phosphat. Das Resultat mit ihr besprechen.', 'Fässler', 'GO', 'CO', '11-14', '11-21', '11-21'),
  T(9, 'Liste', 'Frau Escobar eine Physiotherapie-Praxis für Beckenbodentraining nennen. Sie fragte am 22.10. danach, die Verordnung der Gynäkologin hat sie.', 'Escobar', 'RO', 'RO', '10-22', '11-05', '11-24'),
  T(10, 'Liste', 'Dr. Holenstein im Triemli Park anrufen und fragen, wie es Frau Veraguth geht: Ist das Delir abgeklungen, bekommt sie noch Haldol?', 'Veraguth', 'GO', 'CO', '11-16', '11-24', '11-24'),
  T(11, 'Liste', 'Eliquis 5 mg 1-0-1 in Herrn Steigers Medikamentenliste eintragen (neu seit 18.11., Swiss Ablation). Ihr Freund weiss Bescheid.', 'Steiger', 'GO', 'CO', '11-18', '11-25', '11-25'),
  T(12, 'Liste', 'Herrn Steinbrück beim Orthopäden anmelden, der 2022 die Hüft-TP links eingesetzt hat: Das Röntgen vom 19.11. zeigt eine Lockerung.', 'Specker', 'MI', 'CO', '11-19', '11-26', '11-26'),
  T(13, 'Liste', 'Am Donnerstag, 26.11., prüfen, ob Frau Marmora zum Termin kommt. Wenn nicht: sie anrufen.', 'Matthieu', 'AM', 'CO', '11-12', '11-26', '11-26'),
  T(14, 'Liste', 'Bei Frau Escobar den Blutdruck kontrollieren und fragen, ob sie Candesartan wieder täglich nimmt.', 'Escobar', 'AM', 'CO', '11-09', '11-16', '11-27'),
  T(15, 'Liste', 'Herrn Tornegrosa die bestellten 70 Tabletten Temesta 1 mg abgeben, bevor er Anfang Dezember in die Ferien fährt.', 'Hess', 'GO', 'CO', '11-13', '12-01', '12-01'),
  T(16, 'Kalender', 'Ende November prüfen, ob Frau Erdogan das Wegovy bezahlt hat. Wenn nicht, bei ihr nachfragen.', 'Belal', 'GO', 'CO', '11-04', '11-30', '11-30'),
  T(17, 'Verlauf', 'Evenity-Gabe vom 26.10. verifizieren', 'Mahar', 'RO', 'RO', '11-12', '11-16', '11-23'),
  T(18, 'Aufgabe', 'Arbeitsunfähigkeitszeugnis schreiben', 'Perels', 'MI', 'AM', '11-16', '11-24', '11-24'),
  T(19, 'Liste', 'Jahreskontrollen aufbieten', 'Syvertsen', 'AM', 'RO', '11-02', '11-27', '12-04'),
  T(20, 'Aufgabe', 'Kostengutsprache Physiotherapie beantragen', 'Belal', 'MI', 'GO', '11-18', '11-26', '11-26'),
  T(21, 'Spitex', 'Wundbeurteilung an Spitex zurückmelden', 'Papp', 'GO', 'RO', '11-06', '11-13', '11-18'),
  T(22, 'System', 'Upload-Skript in FileMaker um zwei Schritte ergänzen', '', 'MI', 'RO', '11-15', '11-22', '12-15'),
  T(23, 'BTM', 'BTM-Rezept für THC ausstellen und der Apotheke faxen', 'Weber', 'RO', 'RO', '11-19', '11-23', '11-23'),
  T(24, 'Hero', 'Laborbefund vom 19.11. beurteilen (CRP 410, Kreatinin 161) und die Einweisung organisieren.', 'Zimmerli', 'AM', 'CO', '11-19', '11-19', '11-19', '11-19'),
  T(25, 'Termin', 'Physio-Serie verlängern, 9 Sitzungen', 'Almea', 'AM', 'GO', '11-11', '11-18', '11-18', '11-17'),
  T(26, 'Rezept', 'Multilind-Rezept ausstellen', 'Lechthaler', 'RO', 'GO', '11-11', '11-12', '11-12', '11-12'),
];
const enc = rows => rows.map(r => r.join(C)).join(R);
const sample = Buffer.from([enc(tasks), enc(staff), enc(pats), '2026-11-20', ['1', '', ''].join(C)].join(S), 'utf8').toString('base64');
writeFileSync('preview.html', plain(sample));
writeFileSync('preview-gz.html', boot(sample));

// ---- the web viewer formula: page + fresh data on every evaluation. Saving runs on the server (Kanban: Ändern →
// Perform Script on Server), so the Kanban window itself never changes record and the page is not reloaded.
const fmLiteral = s => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/¶/g, '\\¶') + '"';
const sql = q => `ExecuteSQL ( "${q.replace(/"/g, '\\"')}" ; Char ( 31 ) ; Char ( 30 ) )`;
const wv = `Let ( [
 h = Get ( CurrentDate ) ;
 d = Base64EncodeRFC ( 4648 ;
  ${sql('SELECT "A_Nr", "card_type", "Task", "P_Nr", "M_Nr", "M_Nr_assigned_by", "Erstellungsdatum", "Fälligkeitsdatum_original", "Fälligkeitsdatum", "Erledigungsdatum", "Task_Status", "Source_Line" FROM "Apotheke"')} & Char ( 29 ) &
  ${sql('SELECT "M_Nr", "Kürzel", "Vorname", "Name", "Aktiv", "Therapeuten Nr" FROM "Mitarbeiter"')} & Char ( 29 ) &
  ${sql('SELECT "P_Nr", "Patient:Name", "Patient:Vorname" FROM "Patienten"')} & Char ( 29 ) &
  Year ( h ) & "-" & Right ( "0" & Month ( h ) ; 2 ) & "-" & Right ( "0" & Day ( h ) ; 2 ) & Char ( 29 ) &
  Patienten::Aktuelle Benutzernummer & Char ( 31 ) & $$ICH & Char ( 31 ) & $$ICH_NR )
] ;
 "data:text/html;base64," & Base64EncodeRFC ( 4648 ; Substitute ( ${fmLiteral(boot('__KANBAN_DATA__'))} ; "__KANBAN_DATA__" ; d ) )
)`;
writeFileSync('webviewer-calc.txt', wv);
console.log('js', js.length, 'css', css.length, 'gz-b64', app.length, '| formula', wv.length, 'chars (limit 30000)',
  /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(wv) ? 'CONTROL CHARS!' : 'no control chars');

// ---- script steps (XMSS) to paste
const cdata = s => `<![CDATA[${s}]]>`;
const calc = s => `<Calculation>${cdata(s)}</Calculation>`;
const step = (id, name, inner = '') => `<Step enable="True" id="${id}" name="${name}">${inner}</Step>`;
const setVar = (name, f) => step(141, 'Set Variable', `<Value>${calc(f)}</Value><Repetition>${calc('1')}</Repetition><Name>${name}</Name>`);
const snippet = (file, steps) => writeFileSync(file, `<fmxmlsnippet type="FMObjectList">${steps.join('')}</fmxmlsnippet>`);
// "Kanban: Öffnen" (whole script): the layout (Kanban = layout id 5)
snippet('oeffnen-steps.xml', [step(6, 'Go to Layout', '<LayoutDestination value="SelectedLayout"></LayoutDestination><Layout id="5" name="Kanban"></Layout><Animation value="None"></Animation>')]);
// "Taskliste: Ich bin" (whole script): remember for whom the choice was made (a new login preselects again)
// (no Refresh Window: the Kanban regroups by itself, and a refresh would reload its page)
snippet('ichbin-steps.xml', [setVar('$$ICH', 'Get ( ScriptParameter )'), setVar('$$ICH_NR', 'Patienten::Aktuelle Benutzernummer')]);
// "Taste: Liste": the Taskliste's "Ich bin" starts on the logged-in person too
snippet('liste-steps.xml', [
  setVar('$$ICH', 'Let ( n = Patienten::Aktuelle Benutzernummer ; If ( not IsEmpty ( $$ICH ) and $$ICH_NR = n ; $$ICH ; ExecuteSQL ( "SELECT \\"Kürzel\\" FROM \\"Mitarbeiter\\" WHERE \\"Aktiv\\" = \'Ja\' AND CAST ( \\"Therapeuten Nr\\" AS VARCHAR ( 20 ) ) = ?" ; "" ; "" ; GetAsText ( n ) ) ) )'),
  setVar('$$ICH_NR', 'Patienten::Aktuelle Benutzernummer'),
]);
// "Kanban: Ändern" = one step: hand the change to the server and don't wait (like Patienten's Oskar:Deck-Aktion).
// "Kanban: Ändern (Server)" finds the record on the Taskliste layout (id 3) in its own server session and writes it.
// The client's Kanban window never changes record or mode, so FileMaker has no reason to reload the page.
const isoToDate = key => `Let ( s = JSONGetElement ( $p ; "${key}" ) ; If ( IsEmpty ( s ) ; "" ; Date ( Middle ( s ; 6 ; 2 ) ; Right ( s ; 2 ) ; Left ( s ; 4 ) ) ) )`;
const setField = (fid, fname, f) => step(76, 'Set Field', `${calc(f)}<Field table="Apotheke" id="${fid}" name="${fname}"></Field>`);
snippet('kanban-aendern-server-steps.xml', [
  setVar('$p', 'Get ( ScriptParameter )'),
  step(86, 'Set Error Capture', '<Set state="True"></Set>'),
  step(6, 'Go to Layout', '<LayoutDestination value="SelectedLayout"></LayoutDestination><Layout id="3" name="Taskliste"></Layout>'),
  step(22, 'Enter Find Mode', '<Pause state="False"></Pause><Restore state="False"></Restore>'),
  setField(1, 'A_Nr', 'JSONGetElement ( $p ; "id" )'),
  step(28, 'Perform Find', '<Restore state="False"></Restore>'),
  step(68, 'If', calc('Get ( FoundCount ) = 1')),
  setField(12, 'Task', 'JSONGetElement ( $p ; "task" )'),
  setField(8, 'P_Nr', 'JSONGetElement ( $p ; "pat" )'),
  setField(6, 'M_Nr', 'JSONGetElement ( $p ; "an" )'),
  setField(7, 'M_Nr_assigned_by', 'JSONGetElement ( $p ; "von" )'),
  setField(5, 'Fälligkeitsdatum', isoToDate('due')),
  setField(10, 'Erledigungsdatum', isoToDate('done')),
  setField(13, 'Task_Status', 'JSONGetElement ( $p ; "status" )'),
  step(75, 'Commit Records/Requests', '<NoInteract state="True"></NoInteract><Option state="False"></Option><ESSForceCommit state="False"></ESSForceCommit>'),
  step(70, 'End If'),
]);
snippet('kanban-aendern-steps.xml', [step(164, 'Perform Script on Server',
  '<WaitForCompletion state="False"></WaitForCompletion><DisableStepCollapsed state="False"></DisableStepCollapsed><Calculation><![CDATA[Get ( ScriptParameter )]]></Calculation><Script id="0" name="Kanban: Ändern (Server)"></Script>')]);
// "Kanban: Neue Aufgabe" = the main menu's Oskar:Deck-Aktion, aimed at the Kanban: parameter "karte ¶ nr ¶ JSON",
// "Kanban: Neue Aufgabe (Server)" (a copy of Dokumente's "Oskar:Deck-Aktion (Server)") posts the JSON to Oskar on the
// mini (localhost:2000/api/admin/flight-deck/karte) and returns Oskar's answer; the page gets it via kanbanAnswer.
snippet('neue-aufgabe-server-steps.xml', [
  setVar('$p', 'Get ( ScriptParameter )'),
  setVar('$body', 'GetValue ( $p ; 3 )'),
  step(160, 'Insert from URL', '<NoInteract state="True"></NoInteract><DontEncodeURL state="False"></DontEncodeURL><SelectAll state="True"></SelectAll><DisableStepCollapsed state="False"></DisableStepCollapsed><VerifySSLCertificates state="False"></VerifySSLCertificates><CURLOptions>' + calc('"-X POST --data-binary @$body"') + '</CURLOptions>' + calc('"http://localhost:2000/api/admin/flight-deck/" & GetValue ( $p ; 1 )') + '<Text></Text><Field>$antwort</Field>'),
  step(103, 'Exit Script', calc('$antwort')),
]);
snippet('neue-aufgabe-steps.xml', [
  setVar('$p', 'Get ( ScriptParameter )'),
  step(164, 'Perform Script on Server', '<WaitForCompletion state="True"></WaitForCompletion><DisableStepCollapsed state="False"></DisableStepCollapsed>' + calc('$p') + '<Script id="0" name="Kanban: Neue Aufgabe (Server)"></Script>'),
  setVar('$r', 'Get ( ScriptResult )'),
  step(175, 'Perform JavaScript in Web Viewer', '<DisableStepCollapsed state="False"></DisableStepCollapsed><ObjectName>' + calc('"kanban"') + '</ObjectName><FunctionName>' + calc('"kanbanAnswer"') + '</FunctionName><Parameters Count="2"><P>' + calc('GetValue ( $p ; 2 )') + '</P><P>' + calc('$r') + '</P></Parameters>'),
]);
console.log('steps: oeffnen ichbin liste kanban-aendern kanban-aendern-server neue-aufgabe neue-aufgabe-server');
