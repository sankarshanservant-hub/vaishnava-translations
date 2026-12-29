// Забрать с портала переводы, которые принял куратор, и положить в works/ (GitHub Actions, раз в час). Без ключей: принятое портал отдаёт открыто.
// Присланному не доверяем: имя сочинения — только из catalog.json, номер — число, файлы — только ru/NNN.md, marks/NNN.json и original/NNN.txt,
// всё проходит те же проверки, что и pull request. То, что уже лежит в репозитории, не трогаем: здесь его могли поправить.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMarks, checkText, marksFile } from './rules.mjs';
import { SITE, doneParts, headLack, loadCatalog } from './work.mjs';

const three = (n) => String(n).padStart(3, '0'), names = (p) => (existsSync(p) ? readdirSync(p).sort() : []), one = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Перевод из чата бывает без шапки — ставим свою. */
export function withHead(x, title, of) {
  const lack = headLack(x.text); if (!lack.includes('Сочинение')) return x.text.trim() + '\n';
  const has = /^#\s/.test(x.text.trim()), t = x.text.trim(), first = has ? t.split('\n', 1)[0] : `# ${title}`, rest = has ? t.slice(first.length).trim() : t;
  return [first, '', `- Сочинение: ${x.w}`, `- Часть: ${x.n}${of ? ` из ${of}` : ''}`, ...(x.name ? [`- Прислал: ${one(x.name, 80)}`] : []), `- Чем переведено: ${one(x.how, 80) || 'не указано'}`, '- Сверено со снимками: не указано', '', rest, ''].join('\n');
}
export async function pull(root, get) {
  const cat = loadCatalog(root), added = [], skipped = [], items = (await get('')).items || [];
  for (const i of items) {
    const w = cat.get(i.w), n = i.n; if (!w || !Number.isInteger(n) || n < 1 || n > 999 || !Number.isInteger(i.id)) { skipped.push(`${one(i.w, 80)}: нет в списке`); continue; }
    const at = join(root, 'works', i.w), originals = names(join(at, 'original')); if (doneParts(names(join(at, 'ru'))).includes(n)) continue;
    if (originals.length && n > originals.length) { skipped.push(`${i.w}, часть ${n}: в оригинале ${originals.length}`); continue; }
    const x = await get(i.id); if (!x.ok || typeof x.text !== 'string') { skipped.push(`${i.w}, часть ${n}: текст не пришёл`); continue; }
    const text = withHead({ ...x, w: i.w, n }, w.title, originals.length), bad = checkText(text); if (bad.length || text.length > 500000) { skipped.push(`${i.w}, часть ${n}: ${bad.join('; ') || 'слишком длинно'}`); continue; }
    mkdirSync(join(at, 'ru'), { recursive: true }); writeFileSync(join(at, 'ru', `${three(n)}.md`), text);
    const m = x.marks ? checkMarks(x.marks, text) : null; if (m?.marks) { mkdirSync(join(at, 'marks'), { recursive: true }); writeFileSync(join(at, 'marks', `${three(n)}.json`), marksFile(m.marks)); }
    // исправленный оригинал берём, только если он похож на прежний по длине: случайный обрывок текст не затрёт
    const op = join(at, 'original', `${three(n)}.txt`); let fixed = false;
    if (x.orig && existsSync(op)) { const was = readFileSync(op, 'utf8').trim().length, now = x.orig.trim().length; if (now > was * 0.7 && now < was * 1.6 && Buffer.byteLength(x.orig) < 128 * 1024 && !x.orig.includes('\uFFFD')) { writeFileSync(op, x.orig.trim() + '\n'); fixed = true; } }
    added.push(`${w.title}: часть ${n}${m?.marks ? ', с разметкой' : ''}${fixed ? ', оригинал исправлен' : ''}`);
  }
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
