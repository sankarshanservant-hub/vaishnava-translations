import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkText, doneParts, ranges, scan, statusText, task } from './work.mjs';

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'tr-'));
  const all = { 'catalog.json': JSON.stringify({ works: [{ id: 'a-b', title: 'Книга', author: 'Автор', lang: 'санскрит', originals: [{ url: 'https://x.org/1', where: 'скан' }] }] }), 'TASK.md': '{{title}} {{id}} {{part}}\n{{text}}', 'works/README.md': 'x', ...files };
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
