// Забрать с портала присланные переводы и положить в works/ (GitHub Actions, раз в 10 минут). Без ключей: принятое портал отдаёт открыто.
// Присланному не доверяем: имя сочинения — только из catalog.json, номер — число, файлы — только ru/NNN.md, new-en/NNN.md, marks/NNN.json, original/NNN.txt
// и inbox/<номер>.md (на разбор), всё проходит те же проверки, что и pull request. Готовые переводы не перезаписываем: здесь их могли поправить.
// received.json — номера уже забранного. Дальше перевод сверяют с оригиналом: `node scripts/work.mjs todo` показывает, что ещё не сверено.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TO, checkMarks, checkText, inLang, marksFile } from './rules.mjs';
import { SITE, doneParts, headLack, loadCatalog } from './work.mjs';

const three = (n) => String(n).padStart(3, '0'), names = (p) => (existsSync(p) ? readdirSync(p).sort() : []), one = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Перевод из чата бывает без шапки — ставим свою. */
export function withHead(x, title, of) {
  const lack = headLack(x.text); if (!lack.includes('Сочинение')) {   // шапка уже есть: дописать только, кто прислал
    const t = x.text.trim() + '\n'; if (!x.name || /^- Прислал:/m.test(t.slice(0, 3000))) return t;
    return t.replace(/^(?=- Чем переведено:)/m, () => `- Прислал: ${one(x.name, 80)}\n`);
  }
  const has = /^#\s/.test(x.text.trim()), t = x.text.trim(), first = has ? t.split('\n', 1)[0] : `# ${title}`, rest = has ? t.slice(first.length).trim() : t;
  return [first, '', `- Сочинение: ${x.w}`, `- Часть: ${x.n}${of ? ` из ${of}` : ''}`, ...(x.name ? [`- Прислал: ${one(x.name, 80)}`] : []), `- Чем переведено: ${one(x.how, 80) || 'не указано'}`, '- Сверено со снимками: не указано', '', rest, ''].join('\n');
}
export async function pull(root, get) {
  const cat = loadCatalog(root), added = [], skipped = [], items = (await get('')).items || [], log = join(root, 'received.json');
  const seen = new Set(existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')).ids : []), before = seen.size;
  for (const i of items) {
    if (!Number.isInteger(i.id) || seen.has(i.id)) continue;   // что уже забрали, второй раз не берём, даже если файл отсюда убрали
    const w = cat.get(i.w), n = i.n; if (!w || !Number.isInteger(n) || n < 0 || n > 999) { skipped.push(`${one(i.w, 80)}: нет в списке`); continue; }
    const x = await get(i.id); if (!x.ok || typeof x.text !== 'string' || x.text.length > 500000) { skipped.push(`${i.w}, №${i.id}: текст не пришёл`); continue; }
    const at = join(root, 'works', i.w), originals = names(join(at, 'original')), to = i.lang === 'en' ? 'en' : 'ru', dir = TO[to].dir, text = withHead({ ...x, w: i.w, n }, to === 'en' ? w.original_title || w.title : w.title, originals.length), bad = checkText(text); seen.add(i.id);
    if (to === 'en' && !inLang(text, to)) bad.push('не на английском');
    if (!n || bad.length || doneParts(names(join(at, dir))).includes(n) || (originals.length && n > originals.length)) {
      // на разбор: не понять, какая часть, её перевод уже есть или файл не проходит проверку. Кладём как прислали, ничего не теряем
      const why = !n ? 'не понять, какая часть' : bad.length ? bad.join('; ') : 'перевод этой части уже есть', head = [`# ${w.title}`, '', `- На разбор: ${why}`, ...(to === 'en' ? ['- Язык перевода: английский'] : []), `- Какая часть, по словам приславшего: ${one(i.part, 80) || 'не указано'}`, ...(x.name ? [`- Прислал: ${one(x.name, 80)}`] : []), `- Чем переведено: ${one(x.how, 80) || 'не указано'}`];
      mkdirSync(join(at, 'inbox'), { recursive: true }); writeFileSync(join(at, 'inbox', `${i.id}.md`), [...head, '', '---', '', x.text.trim(), ...(x.marks ? ['', '## Разметка', '', '```json', x.marks.trim(), '```'] : []), ''].join('\n'));
      added.push(`${w.title}: на разбор, №${i.id} (${why})`); continue;
    }
    mkdirSync(join(at, dir), { recursive: true }); writeFileSync(join(at, dir, `${three(n)}.md`), text);
    const m = x.marks && to === 'ru' ? checkMarks(x.marks, text) : null; if (m?.marks) { mkdirSync(join(at, 'marks'), { recursive: true }); writeFileSync(join(at, 'marks', `${three(n)}.json`), marksFile(m.marks)); }
    // исправленный оригинал берём, только если он похож на прежний по длине: случайный обрывок текст не затрёт
    const op = join(at, 'original', `${three(n)}.txt`); let fixed = false;
    if (x.orig && existsSync(op)) { const was = readFileSync(op, 'utf8').trim().length, now = x.orig.trim().length; if (now > was * 0.7 && now < was * 1.6 && Buffer.byteLength(x.orig) < 128 * 1024 && !x.orig.includes('\uFFFD')) { writeFileSync(op, x.orig.trim() + '\n'); fixed = true; } }
    added.push(`${w.title}: часть ${n}${to === 'en' ? ', на английский' : ''}${m?.marks ? ', с разметкой' : ''}${fixed ? ', оригинал исправлен' : ''}`);
  }
  if (seen.size > before) writeFileSync(log, JSON.stringify({ ids: [...seen].sort((p, q) => p - q) }) + '\n');
  return { added, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const get = async (id) => { const r = await fetch(`${SITE}/api/seva?api=scriptureAccepted${id ? `&id=${id}` : ''}`, { headers: { 'User-Agent': 'vaishnava-translations' }, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`портал ответил ${r.status}`); return r.json(); };
  const { added, skipped } = await pull(root, get);
  for (const t of added) console.log('+ ' + t); for (const t of skipped) console.warn('! ' + t);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `n=${added.length}\n`);
  if (added.length) writeFileSync(join(root, '.pull-message'), `Приняты переводы: ${added.length}\n\n${added.join('\n')}\n`);
  if (!added.length) console.log('Нового нет.');
}
