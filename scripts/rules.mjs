// Правила для присланного: файл перевода и смысловая разметка (MARKUP.md), шаблон задания. Чистые функции, без зависимостей.
// Одна копия в трёх местах: открытый репозиторий переводов (scripts/rules.mjs), HareKrishna docs/translate/open-repo/scripts/rules.mjs
// (отсюда правила берёт страница) и avadhut-archive mirror/scripture-rules.mjs (сервер). Меняете здесь — меняйте везде.

const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
export const UNIT_KINDS = ['мысль', 'стих', 'история', 'ответ на вопрос', 'толкование стиха', 'толкование слова', 'наставление', 'разговор', 'отступление', 'пример', 'аналогия', 'воспоминание', 'молитва', 'прославление', 'чтение', 'описание места', 'правило', 'спор с учением'];
export const LEVELS = ['начинающий', 'изучающий', 'исследователь'];
const VALUES = ['A', 'B', 'C'], WHOSE = ['self', 'other', 'mixed', 'unclear'];
const MAX_UNITS = 200, MAX_TEXT = 700;

/** Языки перевода: папка в works/<id>/ и слово. new-en, а не en: в en/ лежат чужие свободные английские переводы для сравнения. */
export const TO = { ru: { dir: 'ru', into: 'на русском' }, en: { dir: 'new-en', into: 'на английском' } };
/** Задание по шаблону TASK.md для языков langs (ru, en или оба): {{поле}} и куски — {{#ru}}…{{/ru}}, {{#en}}…{{/en}}, {{#both}}…{{/both}} (когда нужны оба). */
export const fill = (tpl, langs, v) => tpl.replace(/\{\{#(ru|en|both)\}\}([^]*?)\{\{\/\1\}\}/g, (_, k, t) => ((k === 'both' ? langs.length > 1 : langs.includes(k)) ? t : '')).replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');
/** На том ли языке перевод. Английский: кириллицы нет и есть обычные слова — санскрит латиницей не пройдёт. */
export function inLang(text, to) {
  const t = body(text), all = (t.match(/\p{L}/gu) || []).length, ru = (t.match(/[а-яё]/gi) || []).length;
  if (to !== 'en') return ru > 0 && ru >= all * 0.5;
  const w = t.toLowerCase().match(/[\p{L}']+/gu) || [], n = w.filter((x) => /^(the|of|and|to|in|is|are|who|that|with|his|her|my|your|for|by|a|i|you|he|she|it|this)$/.test(x)).length;
  return ru <= all * 0.05 && n >= w.length * 0.12;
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

/** Ответ нейросети одним файлом → перевод и разметка: разметка стоит в конце, под заголовком «Разметка» или в блоке ```json. */
export function splitMarks(all) {
  // весь ответ одним блоком ```markdown … ``` — обёртку снимаем
  const s = String(all || '').replace(/\r\n?/g, '\n').replace(/^\s*```(?:markdown|md)[ \t]*\n([^]*?)\n```\s*$/i, '$1'), head = [...s.matchAll(/^[ \t]*(?:#{1,4}[ \t]*|\*\*)Разметка[^\n{]*$/gim)].at(-1);
  let at = head && /^[\s`a-z]*[{[]/i.test(s.slice(head.index + head[0].length)) ? head.index : -1;
  if (at < 0) { const f = [...s.matchAll(/^[ \t]*```(?:json)?[ \t]*\n\s*(?=\{)/gim)].at(-1); if (f && /"units"\s*:/.test(s.slice(f.index))) at = f.index; }
  if (at < 0) return { text: s.trim(), marks: '' };
  const tail = s.slice(at), a = tail.search(/[{[]/), b = Math.max(tail.lastIndexOf('}'), tail.lastIndexOf(']'));
  return { text: s.slice(0, at).trim().replace(/\n*(?:-{3,}|\*{3})\s*$/, '').trim(), marks: b > a ? tail.slice(a, b + 1) : tail.slice(Math.max(a, 0)) };
}

/** Ответ одним файлом, где может быть два перевода: русский, за ним под строкой «# English» английский (или наоборот), и разметка. */
export function splitAll(all) {
  const s = String(all || '').replace(/\r\n?/g, '\n').replace(/^\s*```(?:markdown|md)[ \t]*\n([^]*?)\n```\s*$/i, '$1'), cuts = [];
  for (const m of s.matchAll(/^[ \t]*#{1,3}[ \t]*\**(?:English(?: translation| version)?|Английский(?: перевод)?|Перевод на английский|Русский(?: перевод)?|Перевод на русский)\**[ \t.:]*$/gim)) cuts.push([m.index, m.index + m[0].length]);
  const heads = [...s.matchAll(/^[ \t]*(?:- )?Сочинение:/gm)]; if (heads[1]) { const k = s.lastIndexOf('\n# ', heads[1].index); if (k > heads[0].index) cuts.push([k, k]); }   // второй перевод со своей шапкой, но без строки «# English»
  for (const [x, y] of cuts) {
    const one = splitMarks(s.slice(0, x)), two = splitMarks(s.slice(y)), en = inLang(one.text, 'en') ? one : inLang(two.text, 'en') ? two : null, ru = en === one ? two : one;
    if (en && inLang(ru.text, 'ru')) return { ru: ru.text.replace(/^#{1,3}[ \t]*\**(?:Русский(?: перевод)?|Перевод на русский)\**[ \t.:]*\n+/i, ''), en: en.text, marks: ru.marks || en.marks };
  }
  const { text, marks } = splitMarks(s); return inLang(text, 'en') ? { ru: '', en: text, marks } : { ru: text, en: '', marks };
}

/** Текст для поиска места: без знаков, сносок и разметки, «ё» = «е». */
export const plain = (s) => String(s || '').replace(/\[\^[^\]]+\]/g, ' ').toLowerCase().replace(/ё/g, 'е').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Сам перевод без шапки («- Сочинение: …») и без пояснений к сноскам. */
const body = (t) => String(t || '').split('\n').filter((l) => !/^\s*\[\^[^\]]+\]:/.test(l) && !/^\s*(?:- )?(?:Сочинение|Часть|Оригинал|Издание|Чем переведено|Сверено со снимками|Прислал|Проверка):/.test(l)).join('\n');

const str = (v, n = MAX_TEXT) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, n);
const list = (v, max, n = 160) => [...new Set((Array.isArray(v) ? v : v ? [v] : []).map((x) => str(x, n)).filter(Boolean))].slice(0, max);
const pairs = (v) => (Array.isArray(v) ? (typeof v[0] === 'string' ? [v] : v) : []).filter((p) => Array.isArray(p) && p.length === 2).map((p) => p.map((x) => str(x, 300))).filter((p) => p[0] && p[1]).slice(0, 8);

/**
 * Проверка разметки против перевода. raw — строка JSON или объект.
 * → { marks: { arc, units } только из известных полей или null, errors: с этим не принимаем, notes: стоит поправить, found: сколько мест нашлось }
 */
export function checkMarks(raw, text) {
  const errors = [], notes = [], fail = (e) => ({ marks: null, errors: [e], notes, found: 0 });
  let j = raw;
  if (typeof raw === 'string') {
    const tries = [raw, raw.replace(/[“”„‟]/g, '"')]; j = null;   // Word меняет кавычки на фигурные
    for (const t of tries) { try { j = JSON.parse(t); break; } catch { /* следующая попытка */ } }
    if (!j) return fail('разметка не читается как JSON: проверь запятые, кавычки внутри строк (пиши «ёлочки») и конец');
  }
  const src = Array.isArray(j) ? j : j && j.units; if (!Array.isArray(src) || !src.length) return fail('в разметке нет списка units');
  if (src.length > MAX_UNITS) return fail(`мест больше ${MAX_UNITS}: на одну часть столько не бывает`);
  const hay = ` ${plain(body(text))} `, find = (s, from) => { const p = plain(s); return p ? hay.indexOf(` ${p} `, from) : -1; };
  const units = [], cover = new Uint8Array(hay.length); let from = 0, found = 0;
  src.forEach((x, i) => {
    const u = x && typeof x === 'object' ? x : {}, id = /^u\d{1,3}$/.test(u.id) ? u.id : `u${i + 1}`, no = (t) => errors.push(`${id}: ${t}`);
    const o = { id, title: str(u.title, 120), kind: str(u.kind, 40).toLowerCase(), point: str(u.point), parts: pairs(u.parts), setup: pairs(u.setup), questions: list(u.questions, 6, 200), concepts: list(u.concepts, 6), life: list(u.life, 6), verses: list(u.verses, 20), on: list(u.on, 10), people: list(u.people, 20), about: list(u.about, 10), places: list(u.places, 20), images: list(u.images, 10),
      value: str(u.value, 1).toUpperCase(), level: str(u.level, 20).toLowerCase(), attribution: str(u.attribution, 10).toLowerCase() || 'self', of: str(u.of, 160), standalone: u.standalone !== false, context: str(u.context), inside: list(u.inside, 20, 5), quote: str(u.quote, 400), intimate: u.intimate === true, note: str(u.note) };
    if (units.some((y) => y.id === id)) no('такой id уже есть');
    if (!o.title) no('нет title'); if (!o.point) no('нет point');
    if (!UNIT_KINDS.includes(o.kind)) no(`kind «${o.kind}» нет в списке`); if (!VALUES.includes(o.value)) no('value — A, B или C'); if (!LEVELS.includes(o.level)) no('level — начинающий, изучающий или исследователь'); if (!WHOSE.includes(o.attribution)) no('attribution — self, other, mixed или unclear');
    if (!o.parts.length) no('parts — пары [«первые слова места», «последние слова места»]');
    if (o.value !== 'C' && o.questions.length < 2) notes.push(`${id}: у A и B нужны 2–5 вопросов`);
    if (o.quote && find(o.quote, 0) < 0) { notes.push(`${id}: фразы из quote в переводе нет, она снята`); o.quote = ''; }
    let ok = o.parts.length > 0;
    for (const [a, b] of o.parts) {
      // места идут по порядку: ищем от начала прошлого, иначе с начала текста
      let s = find(a, from); if (s < 0) s = find(a, 0);
      let e = s < 0 ? -1 : find(b, s); if (s < 0 || e < 0) { ok = false; notes.push(`${id}: в переводе нет слов «${(s < 0 ? a : b).slice(0, 60)}»`); continue; }
      e += plain(b).length + 1; cover.fill(1, s, e); if (!o.inside.length) from = s;
    }
    if (ok) found++;
    units.push(Object.fromEntries(Object.entries(o).filter(([k, v]) => !(v === '' || v === false && k !== 'standalone' || Array.isArray(v) && !v.length))));
  });
  for (const u of units) if (u.inside) { u.inside = u.inside.filter((x) => x !== u.id && units.some((y) => y.id === x)); if (!u.inside.length) delete u.inside; }
  if (units.length && found < units.length * 0.7) errors.push(`места не находятся в переводе: ${units.length - found} из ${units.length}. Скопируй первые и последние слова буква в букву`);
  const share = hay.length > 2 ? cover.reduce((n, x) => n + x, 0) / hay.length : 1; if (share < 0.6) notes.push(`размечено ${Math.round(share * 100)}% текста: проверь, не пропущено ли содержательное`);
  const arc = str(j.arc, 1500); if (!arc) notes.push('нет arc: о чём эта часть целиком');
  return { marks: { ...(arc ? { arc } : {}), units }, errors, notes, found };
}
/** Файл разметки: по строке на место, чтобы правку было видно. */
export const marksFile = (m) => `{${m.arc ? `"arc":${JSON.stringify(m.arc)},\n` : ''}"units":[\n${m.units.map((u) => JSON.stringify(u)).join(',\n')}\n]}\n`;
