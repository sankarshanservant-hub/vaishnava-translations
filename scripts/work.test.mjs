import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pull, withHead } from './pull.mjs';
import { checkMarks, fill, inLang, splitAll, splitMarks } from './rules.mjs';
import { checkText, doneParts, ranges, scan, send, statusText, task, todo, unranges } from './work.mjs';

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'tr-'));
  const all = { 'catalog.json': JSON.stringify({ works: [{ id: 'a-b', title: 'Книга', author: 'Автор', lang: 'санскрит', originals: [{ url: 'https://x.org/1', where: 'скан' }] }] }), 'TASK.md': '{{title}} {{id}} {{part}}{{ready}}\n{{text}}', 'works/README.md': 'x', ...files };
  for (const [p, t] of Object.entries(all)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }
  return root;
}
const bare = (root) => { const { notes, ...r } = scan(root); return r; };
test('черновик без work.json — уже черновик', () => {
  assert.deepEqual(bare(repo({ 'works/a-b/ru/01.md': '**1.** Стих.' })), { errors: [], works: { 'a-b': { s: 'draft', n: 1, d: '1' } }, texts: {} });
});
test('состояние и число частей — из work.json', () => {
  assert.deepEqual(bare(repo({ 'works/a-b/ru/01.md': 'т', 'works/a-b/work.json': '{"status":"review","parts":3}' })).works, { 'a-b': { s: 'review', n: 1, of: 3, d: '1' } });
});
test('«сверено» — только когда всё на месте', () => {
  assert.match(scan(repo({ 'works/a-b/ru/01.md': 'т', 'works/a-b/work.json': '{"status":"checked","parts":3}' })).errors[0], /1 из 3/);
});
test('чужое сочинение, чужие файлы и плохие имена не проходят', () => {
  const { errors } = scan(repo({ 'works/zzz/ru/01.md': 'т', 'works/a-b/ru/glava.md': 'т', 'works/a-b/ru/01.md': 'т', 'works/a-b/run.sh': 'x' }));
  assert.equal(errors.length, 3);
});
test('HTML, опасные ссылки и сноски без пары', () => {
  assert.deepEqual(checkText('**1.** Стих [?].[^1] [сайт](https://x.org)\n\n[^1]: Пояснение.'), []);
  assert.match(checkText('<script>1</script>')[0], /HTML/);
  assert.match(checkText('[x](javascript:alert)')[0], /ссылка/);
  assert.match(checkText('[x]: data:text/html,1')[0], /ссылка/);
  assert.match(checkText('Стих.[^2]')[0], /пояснения/);
  assert.match(checkText('Стих.\n\n[^2]: Да.')[0], /ни к чему/);
});
const SRC = '{"url":"https://x.org/1","kind":"ocr"}';
const TEXT = { 'works/a-b/source.json': SRC, 'works/a-b/original/001.txt': 'первая', 'works/a-b/original/002.txt': 'вторая', 'works/a-b/original/003.txt': 'третья' };
test('оригинал лежит частями; перевод части 2 — ru/002.md; сводка знает, что готово', () => {
  assert.deepEqual(bare(repo(TEXT)), { errors: [], works: {}, texts: { 'a-b': [3, 1] } });
  const r = bare(repo({ ...TEXT, 'works/a-b/ru/002.md': 'т', 'works/a-b/ru/003-1.md': 'т', 'works/a-b/ru/003-2.md': 'т', 'works/a-b/en/001.txt': 'text' }));
  assert.deepEqual(r, { errors: [], works: { 'a-b': { s: 'draft', n: 2, of: 3, d: '2-3' } }, texts: { 'a-b': [3, 1, 1] } });
  assert.deepEqual(JSON.parse(statusText(r)), { works: r.works, texts: r.texts });
  assert.deepEqual(doneParts(['001.md', '02.md', '010-a.md', 'x.md']), [1, 2, 10]); assert.equal(ranges([1, 2, 3, 7, 9, 10]), '1-3,7,9-10');
});
test('оригинал без источника, с пропуском, пустой или лишняя часть перевода — ошибка', () => {
  const errs = (x) => scan(repo(x)).errors.join('\n');
  assert.match(errs({ 'works/a-b/original/001.txt': 'т' }), /откуда взят/); assert.match(errs({ ...TEXT, 'works/a-b/source.json': '{"url":"javascript:1","kind":"x"}' }), /url[^]*kind/);
  assert.match(errs({ 'works/a-b/source.json': SRC, 'works/a-b/original/002.txt': 'т' }), /001\.txt/); assert.match(errs({ ...TEXT, 'works/a-b/original/002.txt': ' ' }), /пустой/);
  assert.match(errs({ ...TEXT, 'works/a-b/ru/004.md': 'т' }), /4-я/);
});
test('в задании — сам текст: первая непереведённая часть или та, что просят', () => {
  assert.equal(task(repo({ ...TEXT, 'works/a-b/ru/001.md': 'т' }), 'a-b'), 'Книга a-b Часть: 2 из 3\nвторая');
  assert.equal(task(repo(TEXT), 'a-b', '3'), 'Книга a-b Часть: 3 из 3\nтретья');
  for (const n of ['0', '4', 'x']) assert.throws(() => task(repo(TEXT), 'a-b', n));
  const mag = { ...TEXT, 'works/a-b/source.json': '{"url":"https://x.org/1","kind":"ocr","issues":[["№ 1",1],["№ 2–3",2]]}' };   // журнал: можно попросить номер
  assert.equal(task(repo(mag), 'a-b', '№ 2–3'), 'Книга a-b Часть: 2 из 3 (журнал, № 2–3: части 2–3)\nвторая'); assert.equal(task(repo({ ...mag, 'works/a-b/ru/002.md': 'т' }), 'a-b', '№ 2–3'), 'Книга a-b Часть: 3 из 3 (журнал, № 2–3: части 2–3)\nтретья');
  assert.deepEqual(scan(repo(mag)).errors, []); assert.match(scan(repo({ ...mag, 'works/a-b/source.json': '{"url":"https://x.org/1","kind":"ocr","issues":[["№ 1",2]]}' })).errors.join(), /issues/);
  assert.match(task(repo({}), 'a-b'), /всё сочинение\nСамого текста здесь пока нет[^]*SCAN\.md[^]*- https:\/\/x\.org\/1 — скан$/); assert.throws(() => task(repo({}), 'нет'));
});
test('переведённое не берём, а начатое проверку проходит', () => {
  const root = repo({ ...TEXT, 'works/a-b/ru/001.md': 'т', 'catalog.json': JSON.stringify({ works: [{ id: 'a-b', title: 'Книга', author: 'А', lang: 'санскрит', done: 'https://x.org/ru' }] }) });
  assert.throws(() => task(root, 'a-b'), /уже есть, https:\/\/x\.org\/ru/); assert.deepEqual(scan(root).errors, []);
});
test('шапка перевода: чего нет — подсказка, а не ошибка', () => {
  assert.deepEqual(scan(repo({ 'works/a-b/ru/01.md': '- Сочинение: a-b\n- Чем переведено: x\n- Сверено со снимками: нет\n\nТекст.' })).notes, []);
  const r = scan(repo({ 'works/a-b/ru/01.md': 'Текст.' })); assert.deepEqual(r.errors, []); assert.match(r.notes[0], /Сверено со снимками/);
});
const RU = 'Господь дарует прибежище всем, кто обратился к Нему. Преданный видит в беде милость.\n';
const U = (x = {}) => ({ id: 'u1', title: 'Прибежище', kind: 'мысль', point: 'Господь принимает каждого.', parts: [['Господь дарует прибежище', 'в беде милость']], questions: ['Примет ли меня Бог?', 'К кому идти?'], value: 'A', level: 'начинающий', attribution: 'self', ...x });
const M = (...u) => JSON.stringify({ arc: 'О прибежище.', units: u });
test('разметка: к каждой части свой файл; чего нет в списках — ошибка; место не нашлось после правки — подсказка', () => {
  const at = (f) => scan(repo({ ...TEXT, 'works/a-b/ru/002.md': RU, ...f }));
  assert.deepEqual(at({ 'works/a-b/marks/002.json': M(U()) }).errors, []); assert.match(at({ 'works/a-b/marks/003.json': M(U()) }).errors.join(), /нет перевода/); assert.match(at({ 'works/a-b/marks/x.json': '{}' }).errors.join(), /001\.json/);
  assert.match(at({ 'works/a-b/marks/002.json': M(U({ kind: 'сказка', level: '', value: 'S' })) }).errors.join(), /сказка[^]*value[^]*level/); assert.match(at({ 'works/a-b/marks/002.json': '{' }).errors.join(), /JSON/);
  const r = at({ 'works/a-b/marks/002.json': M(U({ parts: [['этих слов нет', 'совсем']] })) }); assert.deepEqual(r.errors, []); assert.match(r.notes.join(), /не находятся/);
});
test('ответ одним файлом: перевод отдельно, разметка отдельно — как бы её ни оформили', () => {
  const m = M(U()), t = '# Книга\n\n**1.** Стих.\n\n```\nкод\n```';
  for (const s of [`${t}\n\n## Разметка\n\n\`\`\`json\n${m}\n\`\`\`\n`, `${t}\n\n---\n\n**Разметка**\n${m}`, `${t}\n\n\`\`\`json\n${m}\n\`\`\``, `\`\`\`markdown\n${t}\n\n## Разметка\n${m}\n\`\`\``, `${t}\r\n\r\n### Разметка (JSON)\r\n${m}`]) { const x = splitMarks(s); assert.equal(x.text, t); assert.deepEqual(JSON.parse(x.marks), JSON.parse(m)); }
  assert.deepEqual(splitMarks('Перевод.\n\n## Разметка поля\n\nКрестьянин мерил поле.'), { text: 'Перевод.\n\n## Разметка поля\n\nКрестьянин мерил поле.', marks: '' });
  assert.equal(checkMarks(m.replaceAll('"', '”'), RU).found, 1); assert.equal(checkMarks(M(U({ parts: [['ГОСПОДЬ  дарует — прибежище', 'милость']] })), RU).found, 1);
  const c = checkMarks(M(U({ inside: ['u1', 'u9'], x: 1, quote: 'Такой фразы нет' })), RU); assert.deepEqual(Object.keys(c.marks.units[0]).includes('x'), false); assert.equal(c.marks.units[0].quote, undefined); assert.equal(c.marks.units[0].inside, undefined);
});
test('отправка: с кодом — на сайт; без кода, без связи или с устаревшим кодом — один файл для человека', async () => {
  const root = repo({ ...TEXT, 'works/a-b/ru/002.md': '- Чем переведено: Модель\n\n' + RU, 'works/a-b/marks/002.json': M(U()) }), sent = [];
  const via = (j) => async (u, o) => { sent.push([u, JSON.parse(o.body)]); return { json: async () => j }; };
  assert.deepEqual(await send(root, 'a-b', '2', 'k', via({ ok: true, say: 'Принято.' })), { ok: true, text: 'Принято.' }); assert.equal(sent[0][0], 'https://harekrishna.info/api/seva'); assert.deepEqual([sent[0][1].action, sent[0][1].how, JSON.parse(sent[0][1].marks).units.length], ['scripture_submit', 'Модель', 1]);
  assert.match((await send(root, 'a-b', '2', 'k', via({ error: 'fix', say: 'Не принято.', problems: ['HTML'] }))).text, /Исправь:\n- HTML/);
  for (const x of [await send(root, 'a-b', '2', ''), await send(root, 'a-b', '2', 'k', async () => { throw new Error('нет сети'); }), await send(root, 'a-b', '2', 'k', via({ error: 'bad_code', say: 'Устарел.' }))]) assert.match(x.text, /a-b-002\.md[^]*Прислать перевод/);
  assert.equal(splitMarks(readFileSync(join(root, 'a-b-002.md'), 'utf8')).marks.length > 50, true); await assert.rejects(send(root, 'a-b', '3', 'k'), /Нет перевода/); await assert.rejects(send(root, '../x', '1', 'k'), /Нет сочинения/);
});
test('готовая шапка остаётся, добавляется только, кто прислал', () => {
  const t = '# Книга\n\n- Сочинение: a-b\n- Часть: 2 из 3\n- Чем переведено: Модель\n- Сверено со снимками: да\n\nТекст';
  assert.match(withHead({ w: 'a-b', n: 2, name: 'Анна $& x', text: t }, 'Книга', 3), /- Часть: 2 из 3\n- Прислал: Анна \$& x\n- Чем переведено: Модель\n/); assert.equal(withHead({ w: 'a-b', n: 2, name: '', text: t }, 'Книга', 3), t + '\n');
});
test('присланное кладётся само; непонятное — на разбор; готовое не трогаем, забранное второй раз не берём', async () => {
  const root = repo({ ...TEXT, 'works/a-b/ru/001.md': '- Проверка: Claude, 29.12.2026\n\nуже есть' }), store = { 1: { w: 'a-b', n: 1, text: 'другое' }, 2: { w: 'a-b', n: 2, text: RU, marks: M(U()), name: 'Анна\n# x', how: 'Модель', orig: 'вторая!' }, 3: { w: 'a-b', n: 9, text: RU }, 4: { w: '../../evil', n: 1, text: RU }, 5: { w: 'a-b', n: 3, text: '<script>' }, 6: { w: 'a-b', n: '3/../x', text: RU }, 7: { w: 'a-b', n: 0, part: 'Стихи 1–5', text: RU, marks: M(U()) } };
  const get = async (id) => (id ? { ok: true, id, ...store[id] } : { ok: true, items: Object.entries(store).map(([i, x]) => ({ id: Number(i), w: x.w, n: x.n, part: x.part })) });
  const r = await pull(root, get), at = (f) => readFileSync(join(root, 'works/a-b', f), 'utf8'); assert.equal(r.added.length, 5); assert.ok(r.added.includes('Книга: часть 2, с разметкой, оригинал исправлен')); assert.equal(r.skipped.length, 2);
  assert.match(at('ru/002.md'), /^# Книга\n\n- Сочинение: a-b\n- Часть: 2 из 3\n- Прислал: Анна # x\n- Чем переведено: Модель\n/); assert.match(at('ru/001.md'), /уже есть/);
  assert.match(at('inbox/7.md'), /не понять, какая часть[^]*Стихи 1–5[^]*## Разметка/); assert.match(at('inbox/1.md'), /уже есть[^]*другое/);
  const s = scan(root); assert.deepEqual(s.errors, []); assert.deepEqual(todo(root), { parts: ['works/a-b/ru/002.md'], inbox: ['1', '3', '5', '7'].map((n) => `works/a-b/inbox/${n}.md`) });
  // пришло только «на разбор», ни оригинала, ни перевода ещё нет — приём остальных не встаёт (30.12.2026)
  { const only = mkdtempSync(join(tmpdir(), 'inbox-')); cpSync(join(root, 'catalog.json'), join(only, 'catalog.json')); cpSync(join(root, 'works/a-b/inbox'), join(only, 'works/a-b/inbox'), { recursive: true }); assert.deepEqual(scan(only).errors, []); rmSync(only, { recursive: true }); }
  rmSync(join(root, 'works/a-b/inbox'), { recursive: true }); rmSync(join(root, 'works/a-b/ru/002.md')); assert.deepEqual((await pull(root, get)).added, []);
});
test('журнал: переведённое на портале не предлагаем, статьи называем', () => {
  const src = (ready) => JSON.stringify({ url: 'https://x.org/1', kind: 'ocr', issues: [['№ 1', 1], ['№ 2', 3]], ready });
  const r = repo({ ...TEXT, 'works/a-b/source.json': src({ parts: '1', articles: [[1, 2, 'Foreword', 'Предисловие', '/articles/predislovie/']] }) });
  assert.deepEqual(scan(r).errors, []);
  const said = 'Книга a-b Часть: 2 из 3 (журнал, № 1: части 1–2)\nУже переведено, эти статьи пропусти: «Foreword» (https://harekrishna.info/articles/predislovie/)\nвторая';
  assert.equal(task(r, 'a-b'), said); assert.equal(task(r, 'a-b', '№ 1'), said);
  assert.equal(task(r, 'a-b', '3'), 'Книга a-b Часть: 3 из 3 (журнал, № 2: части 3–3)\nтретья');
  assert.deepEqual(unranges('1-3,7'), [1, 2, 3, 7]); assert.deepEqual(unranges(''), []);
  for (const bad of [{ parts: '9', articles: [] }, { parts: '', articles: [[1, 2, 'x', 'x', 'javascript:1']] }, []]) assert.match(scan(repo({ ...TEXT, 'works/a-b/source.json': src(bad) })).errors.join(), /ready/);
});
const EN = 'The Lord gives shelter to every soul who turns to Him with a simple heart, and the devotee sees His mercy in the midst of trouble.';
const CAT = (x) => JSON.stringify({ works: [{ id: 'a-b', title: 'Книга', original_title: 'Grantha', author: 'Автор', lang: 'санскрит', english: true, ...x }] }), TPL = '{{part}} {{where}}{{#ru}} РУ{{/ru}}{{#both}} И{{/both}}{{#en}} EN{{/en}} {{name}}';
test('нет свободного английского — задание сразу на два языка; дальше только на тот, которого не хватает', () => {
  const t = (f, part, x) => task(repo({ ...TEXT, 'catalog.json': CAT(x), 'TASK.md': TPL, ...f }), 'a-b', part), ru = { 'works/a-b/ru/001.md': RU }, en = { 'works/a-b/new-en/001.md': EN };
  assert.equal(t({}), 'Часть: 1 из 3 `works/a-b/ru/001.md` (русский) и `works/a-b/new-en/001.md` (английский) РУ И EN Книга');
  assert.match(t(ru), /^Часть: 2 .* РУ И EN/); assert.equal(t(ru, '1'), 'Часть: 1 из 3 `works/a-b/new-en/001.md` EN Grantha'); assert.match(t(en, '1'), / РУ Книга$/); assert.match(t({ 'works/a-b/en/001.txt': 'text' }), / РУ Книга$/); assert.match(t({}, '', { english: false }), / РУ Книга$/);
  assert.match(t({}, '', { done: 'https://harekrishna.info/x/' }), / EN Grantha$/); assert.throws(() => t({}, '', { done: 'https://harekrishna.info/x/', english: false }), /переводить не нужно/);
});
test('английский: своя папка new-en, свой счёт частей; два перевода уходят вместе', async () => {
  const root = repo({ ...TEXT, 'works/a-b/ru/001.md': RU, 'works/a-b/ru/002.md': '- Чем переведено: Модель\n\n' + RU, 'works/a-b/marks/002.json': M(U()), 'works/a-b/new-en/002.md': EN }), s = scan(root), sent = [];
  assert.deepEqual(s.errors, []); assert.deepEqual(s.english, { 'a-b': { s: 'draft', n: 1, of: 3, d: '2' } }); assert.equal(s.works['a-b'].d, '1-2'); assert.deepEqual(JSON.parse(statusText(s)).english, s.english); assert.ok(todo(root).parts.includes('works/a-b/new-en/002.md'));
  assert.match(scan(repo({ ...TEXT, 'works/a-b/new-en/001.md': RU })).errors.join(), /на английском/);
  await send(root, 'a-b', '2', 'k', async (u, o) => { sent.push(JSON.parse(o.body)); return { json: async () => ({ ok: true, say: 'Принято.' }) }; }); assert.deepEqual([sent[0].english, sent[0].how, !!sent[0].marks], [EN, 'Модель', true]);
  await send(root, 'a-b', '2', ''); const x = splitAll(readFileSync(join(root, 'a-b-002.md'), 'utf8')); assert.match(x.ru, new RegExp(RU.slice(0, 20))); assert.deepEqual([x.en, JSON.parse(x.marks).units.length], [EN, 1]);
  const { execFileSync } = await import('node:child_process'), git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]); git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x'); writeFileSync(join(root, 'works/a-b/new-en/001.md'), EN);
  await send(root, 'a-b', '1', 'k', async (u, o) => { sent.push(JSON.parse(o.body)); return { json: async () => ({ ok: true, say: 'Принято.' }) }; }); assert.deepEqual([sent[1].text, sent[1].english], ['', EN]);   // русский уже лежал в репозитории
});
test('ответ одним файлом с двумя переводами: в любом порядке, с заголовком и без него', () => {
  const m = '\n\n## Разметка\n\n```json\n' + M(U()) + '\n```', h = (t) => `# ${t}\n\n- Сочинение: a-b\n\n`, p = (s) => { const x = splitAll(s); return [x.ru.includes(RU.slice(0, 30)), x.en.includes(EN.slice(0, 30)), !!x.marks, x.ru.includes('The Lord')]; };
  for (const s of [`${RU}\n\n# English\n\n${EN}${m}`, `${RU}${m}\n\n## English translation\n${EN}`, `# English\n\n${EN}\n\n# Русский\n\n${RU}${m}`, `${h('Книга')}${RU}\n\n${h('Grantha')}${EN}${m}`, '```markdown\n' + `${RU}\n\n# English\n\n${EN}` + '\n```' + m]) assert.deepEqual(p(s), [true, true, true, false], s.slice(0, 40));
  assert.deepEqual(splitAll(RU), { ru: RU.trim(), en: '', marks: '' }); assert.deepEqual(splitAll(EN), { ru: '', en: EN, marks: '' }); assert.equal(splitAll(`${RU}\n\n# English\n\nещё по-русски ${RU}`).en, '');
  assert.equal(inLang('- Сочинение: a-b\n- Прислал: Анна\n\n' + EN, 'en'), true); assert.equal(inLang('śrī-kṛṣṇa caitanya prabhu nityānanda '.repeat(9), 'en'), false); assert.equal(inLang(EN, 'ru'), false);
});
test('присланный английский: в new-en, рядом с русским; не английский — на разбор', async () => {
  const root = repo({ ...TEXT, 'works/a-b/ru/001.md': RU }), store = { 1: { w: 'a-b', n: 1, lang: 'en', text: EN, marks: M(U()) }, 2: { w: 'a-b', n: 2, lang: 'en', text: RU } };
  const r = await pull(root, async (id) => (id ? { ok: true, id, ...store[id] } : { ok: true, items: Object.entries(store).map(([i, x]) => ({ id: Number(i), w: x.w, n: x.n, lang: x.lang })) }));
  assert.deepEqual(r.added.map((t) => t.slice(0, 40)), ['Книга: часть 1, на английский', 'Книга: на разбор, №2 (не на английском)']); assert.match(readFileSync(join(root, 'works/a-b/new-en/001.md'), 'utf8'), /The Lord/); assert.match(readFileSync(join(root, 'works/a-b/inbox/2.md'), 'utf8'), /Язык перевода: английский/); assert.deepEqual(scan(root).errors, []);
});
