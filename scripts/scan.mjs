// Снимки страниц книги → распознанный текст, который нейросеть сверяет глазами. Без зависимостей; нужны poppler и tesseract (SCAN.md).
//   node scripts/scan.mjs tools                              — чего не хватает и как поставить
//   node scripts/scan.mjs pages <id> --pages 10-25           — снимки и распознанный текст страниц 10–25 в .scan/<id>/
//   node scripts/scan.mjs pages <id> --part 5                — примерные страницы пятой части: чтобы сверить готовый original/005.txt
//        [--url <книга на archive.org или адрес PDF>] [--file книга.pdf] [--lang ben]
//   node scripts/scan.mjs save <id> --pages 10-25 --edition "Калькутта, 1935"  — сверенные страницы (p0010.ok.txt) → original/001.txt …
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from './work.mjs';

const PORTION = 8000, AT_ONCE = 40, OLD = 1965, MAX_PDF = 1024 ** 3;
const BEST = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/';
const LANGS = new Set(['ben', 'san', 'hin', 'eng', 'ori', 'tam', 'tel', 'kan', 'mal', 'asm', 'guj', 'mar', 'urd', 'rus']);
const OURS = /^https?:\/\/([\w-]+\.)*(scsmath\.(org|com)|gaudiyadarshan\.com)\//;
const p4 = (n) => 'p' + String(n).padStart(4, '0'), three = (n) => String(n).padStart(3, '0');
const stop = (m) => { throw new Error(m); };

export const INSTALL = {
  darwin: 'brew install poppler tesseract        (нет brew — https://brew.sh)',
  linux: 'sudo apt-get install -y poppler-utils tesseract-ocr',
  win32: 'winget install -e --id UB-Mannheim.TesseractOCR\nwinget install -e --id oschwartz10612.Poppler\nПотом открой терминал заново: программы появятся в PATH.',
};
/** «10-25» → [10, 25] */
export function range(s) {
  const m = String(s || '').match(/^(\d{1,4})(?:-(\d{1,4}))?$/), a = m && +m[1], b = m && +(m[2] || m[1]);
  if (!m || a < 1 || b < a) stop('--pages: одна страница «12» или подряд «10-25»');
  if (b - a >= AT_ONCE) stop(`За раз — не больше ${AT_ONCE} страниц: их ещё сверять глазами`);
  return [a, b];
}
/** Какими буквами набрано: по готовому тексту, а без него — по языку сочинения. */
export function ocrLang(lang, text = '') {
  const n = (r) => (text.match(r) || []).length, b = n(/[\u0980-\u09FF]/g), d = n(/[\u0900-\u097F]/g);
  if (b + d > 200) return b > d ? (/^бенгал/.test(lang) ? 'ben+eng' : 'ben') : /хинди|брадж/.test(lang) ? 'hin' : 'san';
  for (const [r, l] of [[/^бенгал/, 'ben+eng'], [/бенгальск\S* письм/, 'ben'], [/^санскрит|^маниправ/, 'san'], [/^англ/, 'eng'], [/^ория/, 'ori'], [/^брадж|^врадж|^хинди/, 'hin'], [/^ассам/, 'asm'], [/^тамил/, 'tam'], [/^телугу/, 'tel'], [/^урду/, 'urd']]) if (r.test(lang)) return l;
  return 'san';
}
/** Части около 8000 знаков, рвём на пустой строке. Так же нарезаны все остальные оригиналы. */
export function portions(text, size = PORTION) {
  const out = []; let cur = [], n = 0;
  for (const b of text.split(/\n\s*\n/).filter((x) => x.trim())) {
    for (const piece of b.length <= size ? [b] : b.match(new RegExp(`[^]{1,${size}}(?:\\n|। |॥ |\\. |$)|[^]{1,${size}}`, 'g'))) {
      if (cur.length && n + piece.length > size) { out.push(cur.join('\n\n')); cur = []; n = 0; }
      if (piece.trim()) { cur.push(piece.replace(/^\n+|\n+$/g, '')); n += piece.length + 2; }
    }
  }
  if (cur.length) { if (out.length && n < size / 4) out[out.length - 1] += '\n\n' + cur.join('\n\n'); else out.push(cur.join('\n\n')); }
  return out;
}
/** Примерные страницы части n из of: с запасом по две в обе стороны. */
export const partPages = (n, of, total) => [Math.max(1, Math.floor((n - 1) / of * total) - 1), Math.min(total, Math.ceil(n / of * total) + 2)];
export const archiveId = (u) => String(u || '').match(/^https?:\/\/(?:www\.)?archive\.org\/(?:details|stream|download)\/([\w.-]+)/)?.[1] || '';
const isPdf = (u) => /^https?:\/\/[^\s]+\.pdf(\?|$)/i.test(u);
/** Где снимки: то, что просят; источник текста; первое подходящее издание из списка. */
export const pickUrl = (work, src, asked) => asked || [src?.kind === 'ocr' ? src.url : '', ...(work.originals || []).map((o) => o.url)].find((u) => u && (archiveId(u) || isPdf(u))) || '';
/** Чужое позднее издание в открытый репозиторий не кладём. */
export function mayKeep(url, edition) {
  if (OURS.test(url)) return '';
  const y = Math.max(...(String(edition || '').match(/\b1[789]\d\d\b|\b20\d\d\b/g) || []).map(Number), 0);
  if (!y) return 'Напиши год издания с титульного листа: --edition "Калькутта, 1935". Года нет — оригинал сюда не клади, напиши об этом в pull request';
  return y >= OLD ? `Издание ${y} года: наборный текст и примечания могут быть под защитой. Оригинал не клади, переводи только текст самого автора и напиши об этом в pull request` : '';
}

// установщик на Windows кладёт tesseract в Program Files, а в PATH не добавляет
const WIN = join(process.env.ProgramFiles || 'C:\\Program Files', 'Tesseract-OCR', 'tesseract.exe');
const tesseract = () => (process.platform === 'win32' && existsSync(WIN) ? WIN : 'tesseract');
const has = (cmd, arg) => { const r = spawnSync(cmd, [arg], { stdio: 'ignore' }); return !r.error; };
export const missing = () => [['pdftoppm', '-v'], ['pdfinfo', '-v'], ['tesseract', '--version']].filter(([c, a]) => !has(c === 'tesseract' ? tesseract() : c, a)).map(([c]) => c);
async function get(url, max = 64 << 20) {
  const r = await fetch(url, { headers: { 'User-Agent': 'vaishnava-translations' }, signal: AbortSignal.timeout(15 * 60e3) })
    .catch((e) => stop(`Не достучался до ${new URL(url).host} (${e.cause?.code || e.name}). Нет сети или этой программе туда нельзя: попроси человека скачать PDF и передай --file книга.pdf`));
  if (!r.ok) stop(`${new URL(url).host} ответил ${r.status}${[401, 403].includes(r.status) ? ': закрыто. Не обходи, возьми другое издание или попроси страницы у человека' : ''}`);
  if (Number(r.headers.get('content-length')) > max) stop('Файл слишком большой');
  return Buffer.from(await r.arrayBuffer());
}
async function once(path, url, max) { if (!existsSync(path)) { const b = await get(url, max); writeFileSync(path + '.part', b); renameSync(path + '.part', path); } return path; }

const options = (argv) => { const o = {}; for (let i = 0; i < argv.length; i += 2) { const k = argv[i].match(/^--(pages|part|url|file|lang|edition)$/)?.[1]; if (!k || argv[i + 1] === undefined) stop(`Не понимаю «${argv[i]}»`); o[k] = argv[i + 1]; } return o; };

async function pages(root, id, o) {
  const work = loadCatalog(root).get(id) || stop(`Нет сочинения «${id}» в catalog.json`), at = join(root, 'works', id), dir = join(root, '.scan', id);
  const src = existsSync(join(at, 'source.json')) ? JSON.parse(readFileSync(join(at, 'source.json'), 'utf8')) : null;
  const orig = existsSync(join(at, 'original')) ? readdirSync(join(at, 'original')) : [];
  const url = o.file ? '' : pickUrl(work, src, o.url), item = archiveId(url);
  if (!o.file && !item && !isPdf(url)) stop(`Готового адреса снимков нет. Открой ссылки сам и передай --url или --file:\n${(work.originals || []).map((x) => '  ' + x.url).join('\n')}`);
  const lack = missing().filter((c) => c === 'tesseract' || !item); if (lack.length) stop(`Не хватает программ: ${lack.join(', ')}. Поставь:\n${INSTALL[process.platform] || INSTALL.linux}`);
  mkdirSync(dir, { recursive: true });
  let total = 0, pdf = o.file || '';
  if (item) {
    const m = JSON.parse(await get(`https://archive.org/metadata/${item}`)); if (!m.metadata) stop(`На archive.org нет «${item}»`);
    if (m.metadata['access-restricted-item'] === 'true') stop('Книгу на archive.org выдают только читателям под запись. Не обходи: возьми другое издание или попроси страницы у человека');
    total = Number(m.metadata.imagecount) || 0;
    const list = (m.files || []).filter((f) => f.name.endsWith('_page_numbers.json')); if (list.length > 1) stop(`Там ${list.length} книги. Скачай нужный PDF и передай --file`);
    if (!total && list.length && o.part) total = JSON.parse(await get(`https://archive.org/download/${item}/${encodeURIComponent(list[0].name)}`)).pages?.length || 0;
  } else {
    if (!pdf) pdf = await once(join(dir, 'book.pdf'), url, MAX_PDF);
    if (readFileSync(pdf).subarray(0, 5).toString('latin1') !== '%PDF-') stop('Это не PDF');
    total = Number(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)?.[1]) || stop('PDF не читается');
  }
  let a, b;
  if (o.part) { const n = Number(o.part); if (!(n >= 1 && n <= orig.length)) stop(`Частей ${orig.length}, а просите «${o.part}»`); if (!total) stop('Не знаю, сколько в книге страниц: назови их сам, --pages 10-14'); [a, b] = partPages(n, orig.length, total); b = Math.min(b, a + AT_ONCE - 1); }
  else [a, b] = range(o.pages);
  if (total && b > total) stop(`В книге ${total} страниц`);
  const lang = o.lang || ocrLang(work.lang, orig.length ? readFileSync(join(at, 'original', orig[orig.length >> 1]), 'utf8') : '');
  const tess = join(root, '.scan', 'tessdata'); mkdirSync(tess, { recursive: true });
  for (const l of lang.split('+')) { if (!LANGS.has(l)) stop(`--lang: ${[...LANGS].join(', ')} или два через «+»`); await once(join(tess, `${l}.traineddata`), `${BEST}${l}.traineddata`); }
  for (let n = a; n <= b; n++) {
    const base = join(dir, p4(n)); let img = `${base}.png`;
    // у archive.org снимки считаются с нуля: страница 1 — это n0
    if (item) img = await once(`${base}.jpg`, `https://archive.org/download/${item}/page/n${n - 1}_w2000.jpg`);
    else if (!existsSync(img)) execFileSync('pdftoppm', ['-r', '300', '-f', String(n), '-l', String(n), '-gray', '-png', '-singlefile', pdf, base], { stdio: ['ignore', 'ignore', 'pipe'] });
    if (!existsSync(`${base}.txt`)) execFileSync(tesseract(), [relative(root, img), relative(root, base), '-l', lang, '--tessdata-dir', relative(root, tess), '--psm', '3'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
    console.log(`${n}: ${img}  ·  ${statSync(`${base}.txt`).size > 20 ? `${base}.txt` : 'текста не нашлось, смотри снимок'}`);
  }
  console.log(`\nЯзык распознавания: ${lang}. Буквы на снимке другие — удали .txt и повтори с --lang (бенгальское письмо — ben, деванагари — san).`);
  console.log(orig.length ? `Теперь открой каждый снимок и сверь с ним original/${o.part ? three(o.part) : 'NNN'}.txt. Исправь буквы и допиши пропавшие строки прямо в файле, границы частей не двигай.`
    : `Теперь открой каждый снимок, сверь с ним распознанный текст строка за строкой и запиши чистый в .scan/${id}/${p4(a)}.ok.txt и так далее. Потом: node scripts/scan.mjs save ${id} --pages ${a}-${b} --edition "город, год"`);
}

/** Сверенные страницы → original/ и source.json. Следующие страницы той же книги дописываются новыми частями в конец. */
export function save(root, id, o) {
  const work = loadCatalog(root).get(id) || stop(`Нет сочинения «${id}» в catalog.json`), at = join(root, 'works', id), dir = join(root, '.scan', id), sj = join(at, 'source.json');
  const [a, b] = range(o.pages), src = existsSync(sj) ? JSON.parse(readFileSync(sj, 'utf8')) : null, have = existsSync(join(at, 'original')) ? readdirSync(join(at, 'original')).length : 0;
  const url = src?.url || pickUrl(work, null, o.url) || stop('Откуда книга: --url'), edition = o.edition || src?.edition || '';
  const last = Number(src?.pages?.match(/(\d+)$/)?.[1]) || 0;
  if (have && !last) stop('Оригинал уже лежит целиком. Ошибки букв исправляй прямо в original/');
  if (have && a !== last + 1) stop(`Уже есть страницы ${src.pages}: дальше — с ${last + 1}-й`);
  const no = mayKeep(url, edition); if (no) stop(no);
  const read = [], lack = [];
  for (let n = a; n <= b; n++) { const f = join(dir, `${p4(n)}.ok.txt`); if (existsSync(f)) read.push(readFileSync(f, 'utf8').replace(/\r\n?/g, '\n').trim()); else lack.push(n); }
  if (lack.length) stop(`Не сверены со снимком страницы ${lack.join(', ')}: нужны файлы ${p4(lack[0])}.ok.txt. Пустая страница или предисловие издателя — пустой файл`);
  const out = portions(read.filter(Boolean).join('\n\n')); if (!out.length) stop('Во всех файлах пусто');
  mkdirSync(join(at, 'original'), { recursive: true });
  out.forEach((t, i) => writeFileSync(join(at, 'original', `${three(have + i + 1)}.txt`), t + '\n'));
  writeFileSync(sj, JSON.stringify({ url, where: new URL(url).host, ...(edition ? { edition } : {}), kind: 'ocr', pages: `${src?.pages ? src.pages.split('-')[0] : a}-${b}`, portions: have + out.length, chars: (src?.chars || 0) + out.reduce((s, t) => s + t.length, 0) }, null, 1) + '\n');
  return { from: have + 1, to: have + out.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..'), [cmd, id, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'tools') { const m = missing(); if (m.length) stop(`Не хватает: ${m.join(', ')}. Поставь:\n${INSTALL[process.platform] || INSTALL.linux}`); console.log('✓ всё на месте'); }
    else if (cmd === 'pages' && id) await pages(root, id, options(rest));
    else if (cmd === 'save' && id) { const r = save(root, id, options(rest)); console.log(`✓ works/${id}/original: части ${r.from}–${r.to}. Переводи их в ru/ под теми же номерами`); }
    else stop('node scripts/scan.mjs tools | pages <id> --pages 10-25 | pages <id> --part 5 | save <id> --pages 10-25 --edition "город, год"');
  } catch (e) { console.error(e.message); process.exit(1); }
}
