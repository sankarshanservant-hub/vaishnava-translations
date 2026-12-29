// Тексты и переводы: задание для нейросети, проверка файлов, сводка для портала. Без зависимостей.
//   node scripts/work.mjs task <id> [часть]  — напечатать задание вместе с текстом части (без номера — первая непереведённая; у журнала можно "№ 7")
//   node scripts/work.mjs check [id]         — проверить все файлы в works/ или одно сочинение
//   node scripts/work.mjs todo               — что ещё не сверено с оригиналом и что лежит на разбор
//   node scripts/work.mjs send <id> <часть> [--code КОД] — отправить перевод и разметку на сайт; не вышло — сложить в один файл для человека
//   node scripts/work.mjs status             — собрать status.json (в main это делает GitHub Actions)
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMarks, checkText } from './rules.mjs';
export { checkText };

export const REPO = 'https://github.com/sankarshanservant-hub/vaishnava-translations';
export const SITE = 'https://harekrishna.info';
export const STATUSES = ['draft', 'review', 'checked'];
const MAX = 1024 * 1024, MAX_PART = 128 * 1024, CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

const read = (p) => readFileSync(p, 'utf8');
const files = (p) => (existsSync(p) && lstatSync(p).isDirectory() ? readdirSync(p).sort() : []);
const three = (n) => String(n).padStart(3, '0');
export const loadCatalog = (root) => new Map(JSON.parse(read(join(root, 'catalog.json'))).works.map((w) => [w.id, w]));

/** Номера переведённых частей: ru/003.md и ru/003-2.md — часть 3. */
export const doneParts = (names) => [...new Set(names.map((f) => Number(f.match(/^(\d{2,3})(?:-[a-z0-9-]+)?\.md$/)?.[1] || 0)).filter(Boolean))].sort((a, b) => a - b);
/** [1,2,3,7] → «1-3,7» */
export function ranges(ns) {
  const out = [];
  for (const n of ns) { const l = out.at(-1); if (l && l[1] === n - 1) l[1] = n; else out.push([n, n]); }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',');
}

/** Журнал: номер, в котором лежит часть n, — из issues в source.json. */
export function issueAt(is, n, of) {
  const k = (is || []).findLastIndex(([, a]) => a <= n); return k < 0 ? null : { name: is[k][0], a: is[k][1], b: (is[k + 1]?.[1] ?? of + 1) - 1 };
}
/** Журнал: статьи части n, которые уже есть по-русски на портале, — из ready в source.json. */
export const readyIn = (rd, n) => (rd?.articles || []).filter(([a, b]) => a <= n && b >= n);
const skipText = (list) => (list.length ? `\nУже переведено, эти статьи пропусти: ${list.map(([, , en, , url]) => `«${en}» (${SITE}${url})`).join('; ')}` : '');
/** «1-3,7» → [1, 2, 3, 7] */
export const unranges = (s = '') => s.split(',').filter(Boolean).flatMap((x) => { const [a, b = a] = x.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
const ofIssue = (is, n, of) => { const x = issueAt(is, n, of); return x ? ` (журнал, ${x.name}: части ${x.a}–${x.b})` : ''; };

export function task(root, id, part) {
  const w = loadCatalog(root).get(id); if (!w) throw new Error(`Нет сочинения «${id}» в catalog.json`);
  if (w.done) throw new Error(`«${w.title}» переводить не нужно: ${/^http/.test(w.done) ? `перевод уже есть, ${w.done}` : w.done}. Возьми другое сочинение`);
  const at = join(root, 'works', id), parts = files(join(at, 'original')), ru = doneParts(files(join(at, 'ru')));
  const src = existsSync(join(at, 'source.json')) ? JSON.parse(read(join(at, 'source.json'))) : null;
  const done = [...ru, ...unranges(src?.ready?.parts)];   // переведённое здесь и то, что уже на портале
  // номер журнала: «№ 7» — первая непереведённая часть этого номера
  const is = (src?.issues || []).find(([name]) => name === part), iss = is && issueAt(src.issues, is[1], parts.length);
  const n = iss ? Array.from({ length: iss.b - iss.a + 1 }, (_, i) => iss.a + i).find((i) => !done.includes(i)) || iss.a : part ? Number(part) : parts.findIndex((_, i) => !done.includes(i + 1)) + 1 || 1;
  if (parts.length && !(Number.isInteger(n) && n >= 1 && n <= parts.length)) throw new Error(`Частей ${parts.length}, а просите «${part}»`);
  const text = parts.length ? read(join(at, 'original', parts[n - 1])).trim() : `Самого текста здесь пока нет. Путь 1: сделай его из снимков (SCAN.md), первые 10–20 страниц текста автора. Путь 2: попроси у человека текст или снимки страниц.${w.originals?.length ? ' Где издание:' : ''}\n` + (w.originals || []).map((o) => `- ${o.url}${o.where ? ` — ${o.where}` : ''}`).join('\n');
  const v = { id, title: w.title, author: w.author, lang: w.lang, part: parts.length ? `Часть: ${n} из ${parts.length}${ofIssue(src?.issues, n, parts.length)}` : 'Часть: всё сочинение', ready: parts.length ? skipText(readyIn(src?.ready, n)) : '', n: String(n), file: three(n), repo: REPO, source: src?.url || 'по ссылкам в конце задания', kind: src?.kind === 'ocr' ? 'распознан со снимков страниц, бывают ошибки' : src ? 'набран вручную' : 'его ещё нет, есть снимки страниц', text,
    code: 'нет (его получают на странице сочинения вместе с заданием)', send: `node scripts/work.mjs send ${id} ${n}`, markup: '## Смысловая разметка\nПравила, поля и списки — в файле MARKUP.md в корне репозитория. Прочитай его целиком.' };
  return read(join(root, 'TASK.md')).replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');
}

/** Чего нет в шапке перевода. Не ошибка: перевод из чата кураторы кладут со своей шапкой. */
export const headLack = (text) => ['Сочинение', 'Чем переведено', 'Сверено со снимками'].filter((k) => !new RegExp(`^(?:- )?${k}:`, 'm').test(text.slice(0, 3000)));

export function scan(root) {
  const cat = loadCatalog(root), dir = join(root, 'works'), errors = [], notes = [], works = {}, texts = {};
  for (const id of files(dir)) {
    if (id === 'README.md') continue;
    const at = join(dir, id), e = (file, text) => errors.push(`works/${id}${file ? '/' + file : ''}: ${text}`);
    if (!lstatSync(at).isDirectory()) { e('', 'в works/ лежат только папки сочинений'); continue; }
    if (!cat.has(id)) { e('', 'такого сочинения нет в catalog.json'); continue; }
    const json = (f) => { let j; try { j = JSON.parse(read(join(at, f))); } catch { e(f, 'не читается: проверьте запятые и кавычки'); return {}; } if (!j || typeof j !== 'object' || Array.isArray(j)) { e(f, 'ожидаются поля в фигурных скобках'); return {}; } return j; };
    let meta = {}, src = {};
    for (const f of files(at)) {
      if (f === 'work.json') {
        meta = json(f);
        if (meta.status !== undefined && !STATUSES.includes(meta.status)) e(f, `status — одно из: ${STATUSES.join(', ')}`);
        if (meta.parts !== undefined && !(Number.isInteger(meta.parts) && meta.parts > 0 && meta.parts < 1000)) e(f, 'parts — сколько всего частей, целое число');
        if (meta.by !== undefined && !(Array.isArray(meta.by) && meta.by.every((x) => typeof x === 'string' && x.length <= 80))) e(f, 'by — список имён в кавычках');
      } else if (f === 'source.json') {
        src = json(f);
        if (!/^https?:\/\//.test(src.url || '')) e(f, 'url — откуда взят текст');
        const is = src.issues, last = files(join(at, 'original')).length;
        if (is !== undefined && !(Array.isArray(is) && is.length && is[0]?.[1] === 1 && is.every((x, i) => Array.isArray(x) && typeof x[0] === 'string' && x[0].length <= 80 && Number.isInteger(x[1]) && x[1] <= last && (!i || x[1] > is[i - 1][1])))) e(f, 'issues — номера журнала по порядку: [["№ 1", 1], ["№ 2", 9]], второе число — первая часть номера');
        const rd = src.ready;
        if (rd !== undefined && !(/^(\d+(-\d+)?(,|$))*$/.test(rd?.parts ?? 'x') && unranges(rd.parts).every((n) => n >= 1 && n <= last) && Array.isArray(rd.articles) && rd.articles.every((x) => Array.isArray(x) && x.length === 5 && x[0] >= 1 && x[0] <= x[1] && x[1] <= last && typeof x[2] === 'string' && /^\/[\w/-]+\/$/.test(x[4])))) e(f, 'ready — что уже есть на портале: {"parts":"8-14","articles":[[7,8,"Foreword","Предисловие","/articles/…/"]]}');
        if (!['typed', 'ocr'].includes(src.kind)) e(f, 'kind — typed (набран) или ocr (распознан со снимков)');
      } else if (!['ru', 'marks', 'original', 'en', 'inbox'].includes(f)) e(f, 'здесь ждём папки original, en, ru, marks и файлы source.json, work.json');
    }
    for (const sub of ['original', 'en']) files(join(at, sub)).forEach((f, i) => {
      const p = join(at, sub, f), st = lstatSync(p);
      if (!st.isFile() || f !== `${three(i + 1)}.txt`) { e(`${sub}/${f}`, `по порядку ждём ${three(i + 1)}.txt`); return; }
      const t = st.size > MAX_PART ? null : read(p);
      if (t === null) e(`${sub}/${f}`, 'часть больше 128 КБ, разделите'); else if (!t.trim()) e(`${sub}/${f}`, 'файл пустой'); else if (t.includes('\uFFFD') || CTRL.test(t)) e(`${sub}/${f}`, 'файл не в кодировке UTF-8 или со служебными знаками');
    });
    const of = files(join(at, 'original')).length;
    if (of && !existsSync(join(at, 'source.json'))) e('source.json', 'нужен: откуда взят текст');
    if (of) texts[id] = [of, src.kind === 'ocr' ? 1 : 0, ...(files(join(at, 'en')).length ? [1] : [])];
    const names = [];
    for (const f of files(join(at, 'ru'))) {
      const p = join(at, 'ru', f), st = lstatSync(p);
      if (!st.isFile() || !/^\d{2,3}(-[a-z0-9-]+)?\.md$/.test(f)) { e(`ru/${f}`, 'имя файла — 001.md, 002.md или 001-nachalo.md'); continue; }
      if (st.size > MAX) { e(`ru/${f}`, 'больше 1 МБ, разделите на части'); continue; }
      const t = read(p), lack = headLack(t); names.push(f); for (const b of checkText(t)) e(`ru/${f}`, b); if (lack.length) notes.push(`works/${id}/ru/${f}: в шапке нет «${lack.join('», «')}»`);
    }
    // разметка части: marks/005.json к ru/005.md. Правка перевода может сдвинуть слова места — это подсказка, а не ошибка
    for (const f of files(join(at, 'marks'))) {
      const p = join(at, 'marks', f), n = f.match(/^(\d{3})\.json$/)?.[1], ru = n ? names.filter((x) => doneParts([x])[0] === Number(n)) : [];
      if (!n || !lstatSync(p).isFile()) { e(`marks/${f}`, 'имя файла — 001.json, как у части перевода'); continue; }
      if (!ru.length) { e(`marks/${f}`, `нет перевода этой части: ru/${n}.md`); continue; }
      if (lstatSync(p).size > MAX) { e(`marks/${f}`, 'больше 1 МБ'); continue; }
      const m = checkMarks(read(p), ru.map((x) => read(join(at, 'ru', x))).join('\n\n'));
      for (const b of m.errors) (b.startsWith('места не находятся') && m.marks ? (t) => notes.push(`works/${id}/marks/${f}: ${t}`) : (t) => e(`marks/${f}`, t))(b);
      for (const b of m.notes) notes.push(`works/${id}/marks/${f}: ${b}`);
    }
    // inbox/<номер>.md — присланное, которое ещё не разобрали (scripts/pull.mjs): внутри может быть что угодно, проверяем только имя
    for (const f of files(join(at, 'inbox'))) { const st = lstatSync(join(at, 'inbox', f)); if (!st.isFile() || !/^\d{1,12}\.md$/.test(f) || st.size > 2 * MAX) e(`inbox/${f}`, 'сюда кладёт присланное только scripts/pull.mjs'); }
    const done = doneParts(names), total = of || meta.parts || 0, s = STATUSES.includes(meta.status) ? meta.status : 'draft';
    if (of && done.some((n) => n > of)) e('ru', `в оригинале ${of} частей, а в переводе есть ${done.at(-1)}-я`);
    if (!names.length) { if (!of) e('', 'нет ни оригинала, ни перевода'); continue; }
    if (s === 'checked' && total && done.length < total) e('work.json', `checked, но готово ${done.length} из ${total}`);
    works[id] = { s, n: done.length, ...(total ? { of: total } : {}), d: ranges(done) };
  }
  return { errors, notes, works, texts };
}
export const statusText = ({ works, texts }) => `{"works":${JSON.stringify(works)},\n"texts":${JSON.stringify(texts)}}\n`;

/** Что ждёт сверки: переводы без строки «Проверка:» в шапке и папки inbox. */
export function todo(root) {
  const parts = [], inbox = [];
  for (const id of files(join(root, 'works'))) {
    for (const f of files(join(root, 'works', id, 'ru'))) if (!/^- Проверка: \S/m.test(read(join(root, 'works', id, 'ru', f)).slice(0, 3000))) parts.push(`works/${id}/ru/${f}`);
    for (const f of files(join(root, 'works', id, 'inbox'))) inbox.push(`works/${id}/inbox/${f}`);
  }
  return { parts, inbox };
}
/** Всё готовое по части: перевод, разметка, исправленный оригинал (если его правили). */
export function gather(root, id, part) {
  const at = join(root, 'works', id), n = Number(part), names = files(join(at, 'ru')).filter((f) => doneParts([f])[0] === n);
  if (!loadCatalog(root).has(id)) throw new Error(`Нет сочинения «${id}» в catalog.json`);
  if (!names.length) throw new Error(`Нет перевода works/${id}/ru/${three(n || 1)}.md`);
  const text = names.map((f) => read(join(at, 'ru', f)).trim()).join('\n\n'), mp = join(at, 'marks', `${three(n)}.json`), marks = existsSync(mp) ? read(mp).trim() : '';
  const op = join('works', id, 'original', `${three(n)}.txt`); let original = '';
  if (existsSync(join(root, op))) { try { execFileSync('git', ['-C', root, 'diff', '--quiet', 'HEAD', '--', op], { stdio: 'ignore' }); } catch (x) { if (x.status === 1) original = read(join(root, op)).trim(); } }
  return { text, marks, original, how: (text.match(/^(?:- )?Чем переведено:\s*(.+)$/m) || [])[1] || '' };
}
/** Один файл для человека: перевод, в конце — разметка. Его принимает кнопка «Прислать перевод». */
export const oneFile = ({ text, marks }) => text + (marks ? `\n\n## Разметка\n\n\`\`\`json\n${marks}\n\`\`\`\n` : '\n');
export async function send(root, id, part, code, fetchFn = fetch) {
  const x = gather(root, id, part), byHand = (why) => {
    const file = join(root, `${id}-${three(Number(part))}.md`); writeFileSync(file, oneFile(x));
    return { ok: false, text: `${why}\nВсё сложено в один файл: ${file}\nОтдай его человеку и скажи: «Откройте ${SITE}/library/translations/?w=${id}, нажмите „Прислать перевод“ и приложите этот файл. GitHub не нужен».` };
  };
  if (!code) return byHand('Кода отправки нет.');
  let r; try {
    const a = await fetchFn(`${SITE}/api/seva`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'vaishnava-translations' }, body: JSON.stringify({ action: 'scripture_submit', code, ...x }), signal: AbortSignal.timeout(60000) });
    r = await a.json();
  } catch (e) { return byHand(`Сайт отсюда не открылся (${e.cause?.code || e.message}).`); }
  const list = (name, xs) => (xs?.length ? `\n${name}:\n${xs.map((t) => `- ${t}`).join('\n')}` : '');
  if (r.ok) return { ok: true, text: r.say + list('Стоит поправить и отправить ещё раз, если это нетрудно', r.notes) };
  return r.error === 'fix' ? { ok: false, text: r.say + list('Исправь', r.problems) + list('И посмотри', r.notes) } : byHand(r.say || 'Сайт не принял перевод.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..'), [cmd, id, part] = process.argv.slice(2);
  if (cmd === 'task') { try { console.log(task(root, id, part)); } catch (e) { console.error(e.message); process.exit(1); } }
  else if (cmd === 'send') {
    const c = process.argv.indexOf('--code'); try { const r = await send(root, id, part, c > 0 ? process.argv[c + 1] : ''); console.log(r.text); if (!r.ok) process.exit(1); } catch (e) { console.error(e.message); process.exit(1); }
  } else if (cmd === 'todo') {
    const t = todo(root); console.log([`Не сверено: ${t.parts.length}`, ...t.parts, `На разбор: ${t.inbox.length}`, ...t.inbox].join('\n'));
  } else if (cmd === 'check' || cmd === 'status') {
    const r = scan(root); if (cmd === 'check' && id) for (const k of ['errors', 'notes']) r[k] = r[k].filter((t) => t.startsWith(`works/${id}/`) || t.startsWith(`works/${id}:`));
    for (const e of r.errors) console.error('✗ ' + e);
    for (const n of r.notes) console.warn('! ' + n);
    if (r.errors.length) process.exit(1);
    if (cmd === 'status') writeFileSync(join(root, 'status.json'), statusText(r));
    console.log(`✓ сочинений с текстом: ${Object.keys(r.texts).length}, с переводом: ${Object.keys(r.works).length}`);
  } else { console.error('node scripts/work.mjs task <id> [часть] | send <id> <часть> --code КОД | todo | check [id] | status'); process.exit(1); }
}
