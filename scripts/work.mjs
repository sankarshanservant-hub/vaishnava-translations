// Тексты и переводы: задание для нейросети, проверка файлов, сводка для портала. Без зависимостей.
//   node scripts/work.mjs task <id> [часть]  — напечатать задание вместе с текстом части (без номера — первая непереведённая; у журнала можно "№ 7")
//   node scripts/work.mjs check              — проверить все файлы в works/
//   node scripts/work.mjs status             — собрать status.json (в main это делает GitHub Actions)
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = 'https://github.com/sankarshanservant-hub/vaishnava-translations';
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
const ofIssue = (is, n, of) => { const x = issueAt(is, n, of); return x ? ` (журнал, ${x.name}: части ${x.a}–${x.b})` : ''; };

export function task(root, id, part) {
  const w = loadCatalog(root).get(id); if (!w) throw new Error(`Нет сочинения «${id}» в catalog.json`);
  if (w.done) throw new Error(`«${w.title}» переводить не нужно: ${/^http/.test(w.done) ? `перевод уже есть, ${w.done}` : w.done}. Возьми другое сочинение`);
  const at = join(root, 'works', id), parts = files(join(at, 'original')), done = doneParts(files(join(at, 'ru')));
  const src = existsSync(join(at, 'source.json')) ? JSON.parse(read(join(at, 'source.json'))) : null;
  // номер журнала: «№ 7» — первая непереведённая часть этого номера
  const is = (src?.issues || []).find(([name]) => name === part), iss = is && issueAt(src.issues, is[1], parts.length);
  const n = iss ? Array.from({ length: iss.b - iss.a + 1 }, (_, i) => iss.a + i).find((i) => !done.includes(i)) || iss.a : part ? Number(part) : parts.findIndex((_, i) => !done.includes(i + 1)) + 1 || 1;
  if (parts.length && !(Number.isInteger(n) && n >= 1 && n <= parts.length)) throw new Error(`Частей ${parts.length}, а просите «${part}»`);
  const text = parts.length ? read(join(at, 'original', parts[n - 1])).trim() : `Самого текста здесь пока нет. Путь 1: сделай его из снимков (SCAN.md), первые 10–20 страниц текста автора. Путь 2: попроси у человека текст или снимки страниц.${w.originals?.length ? ' Где издание:' : ''}\n` + (w.originals || []).map((o) => `- ${o.url}${o.where ? ` — ${o.where}` : ''}`).join('\n');
  const v = { id, title: w.title, author: w.author, lang: w.lang, part: parts.length ? `Часть: ${n} из ${parts.length}${ofIssue(src?.issues, n, parts.length)}` : 'Часть: всё сочинение', n: String(n), file: three(n), repo: REPO, source: src?.url || 'по ссылкам в конце задания', kind: src?.kind === 'ocr' ? 'распознан со снимков страниц, бывают ошибки' : src ? 'набран вручную' : 'его ещё нет, есть снимки страниц', text };
  return read(join(root, 'TASK.md')).replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');
}

/** Ошибки одного файла перевода. */
export function checkText(text) {
  const bad = [];
  if (!text.trim()) return ['файл пустой'];
  if (text.includes('\uFFFD')) bad.push('файл не в кодировке UTF-8');
  if (CTRL.test(text)) bad.push('в тексте служебные знаки');
  const tag = text.match(/<\/?[a-z][a-z0-9-]*(\s[^>]*)?\/?>|<!--/i); if (tag) bad.push(`HTML не используем: ${tag[0].slice(0, 40)}`);
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)/g)) if (!/^(https?:\/\/|#)/i.test(m[1])) bad.push(`ссылка не на сайт: ${m[1].slice(0, 60)}`);
  for (const m of text.matchAll(/^ {0,3}\[(?!\^)[^\]]+\]:\s*<?(\S+)/gm)) if (!/^(https?:\/\/|#)/i.test(m[1])) bad.push(`ссылка не на сайт: ${m[1].slice(0, 60)}`);
  const defs = [...text.matchAll(/^\[\^([^\]]+)\]:/gm)].map((m) => m[1]), refs = new Set([...text.replace(/^\[\^[^\]]+\]:/gm, '').matchAll(/\[\^([^\]]+)\]/g)].map((m) => m[1]));
  for (const r of refs) if (!defs.includes(r)) bad.push(`сноска [^${r}] есть в тексте, а пояснения к ней нет`);
  for (const d of new Set(defs)) { if (!refs.has(d)) bad.push(`пояснение [^${d}] ни к чему не относится`); if (defs.filter((x) => x === d).length > 1) bad.push(`пояснение [^${d}] записано дважды`); }
  return bad;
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
        if (!['typed', 'ocr'].includes(src.kind)) e(f, 'kind — typed (набран) или ocr (распознан со снимков)');
      } else if (!['ru', 'original', 'en'].includes(f)) e(f, 'здесь ждём папки original, en, ru и файлы source.json, work.json');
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
    const done = doneParts(names), total = of || meta.parts || 0, s = STATUSES.includes(meta.status) ? meta.status : 'draft';
    if (of && done.some((n) => n > of)) e('ru', `в оригинале ${of} частей, а в переводе есть ${done.at(-1)}-я`);
    if (!names.length) { if (!of) e('', 'нет ни оригинала, ни перевода'); continue; }
    if (s === 'checked' && total && done.length < total) e('work.json', `checked, но готово ${done.length} из ${total}`);
    works[id] = { s, n: done.length, ...(total ? { of: total } : {}), d: ranges(done) };
  }
  return { errors, notes, works, texts };
}
export const statusText = ({ works, texts }) => `{"works":${JSON.stringify(works)},\n"texts":${JSON.stringify(texts)}}\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..'), [cmd, id, part] = process.argv.slice(2);
  if (cmd === 'task') { try { console.log(task(root, id, part)); } catch (e) { console.error(e.message); process.exit(1); } }
  else if (cmd === 'check' || cmd === 'status') {
    const r = scan(root);
    for (const e of r.errors) console.error('✗ ' + e);
    for (const n of r.notes) console.warn('! ' + n);
    if (r.errors.length) process.exit(1);
    if (cmd === 'status') writeFileSync(join(root, 'status.json'), statusText(r));
    console.log(`✓ сочинений с текстом: ${Object.keys(r.texts).length}, с переводом: ${Object.keys(r.works).length}`);
  } else { console.error('node scripts/work.mjs task <id> [часть] | check | status'); process.exit(1); }
}
