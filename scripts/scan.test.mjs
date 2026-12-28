import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { archiveId, mayKeep, ocrLang, partPages, pickUrl, portions, range, save } from './scan.mjs';
import { scan } from './work.mjs';

const U = 'https://archive.org/details/kniga-1935';
function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'sc-')), all = { 'catalog.json': JSON.stringify({ works: [{ id: 'a-b', title: 'Книга', author: 'Автор', lang: 'санскрит', originals: [{ url: 'https://x.org/1' }, { url: U }] }] }), ...files };
  for (const [p, t] of Object.entries(all)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }
  return root;
}
test('страницы, буквы, адрес книги', () => {
  assert.deepEqual(range('10-25'), [10, 25]); assert.deepEqual(range('7'), [7, 7]);
  for (const x of ['', '5-3', '1-99', '0', 'a', '-1']) assert.throws(() => range(x));
  assert.equal(ocrLang('санскрит'), 'san'); assert.equal(ocrLang('санскрит', 'শ্রী'.repeat(100)), 'ben'); assert.equal(ocrLang('бенгальский, санскрит'), 'ben+eng'); assert.equal(ocrLang('санскрит (бенгальским письмом)'), 'ben'); assert.equal(ocrLang('браджбхаша', 'श्री'.repeat(100)), 'hin');
  assert.equal(archiveId(U + '/page/n5'), 'kniga-1935'); assert.equal(archiveId('https://evil.org/?https://archive.org/details/x'), '');
  assert.equal(pickUrl({ originals: [{ url: 'https://x.org/1' }, { url: U }] }), U); assert.equal(pickUrl({}, { kind: 'typed', url: U }), ''); assert.equal(pickUrl({}, { kind: 'ocr', url: U }), U);
  assert.deepEqual(partPages(1, 10, 200), [1, 22]); assert.deepEqual(partPages(10, 10, 200), [179, 200]);
});
test('позднее издание и книгу без года не кладём, книги миссии — можно', () => {
  assert.equal(mayKeep(U, 'Калькутта, 1935'), ''); assert.match(mayKeep(U, 'Вриндаван, 1987'), /1987/); assert.match(mayKeep(U, '1901, репринт 1999'), /1999/); assert.match(mayKeep(U, ''), /год/);
  assert.equal(mayKeep('https://scsmath.org/a.pdf', ''), ''); assert.match(mayKeep('https://evil.org/scsmath.org/a.pdf', ''), /год/);
});
test('части около 8000 знаков, ничего не теряется', () => {
  const t = Array.from({ length: 60 }, (_, i) => `стих ${i} `.repeat(60).trim()).join('\n\n'), p = portions(t);
  assert.ok(p.length > 3 && p.every((x) => x.length <= 10000)); assert.equal(p.join('\n\n'), t); assert.deepEqual(portions(' \n\n '), []);
});
test('сохраняем только сверенные страницы; следующие дописываются в конец', () => {
  const root = repo({ '.scan/a-b/p0010.ok.txt': 'первая '.repeat(900), '.scan/a-b/p0011.ok.txt': '', '.scan/a-b/p0012.txt': 'не сверена' }), o = { edition: 'Калькутта, 1935' };
  assert.throws(() => save(root, 'a-b', { ...o, pages: '10-12' }), /12/); assert.ok(!existsSync(join(root, 'works/a-b')));
  assert.throws(() => save(root, 'a-b', { pages: '10-11' }), /год/); assert.throws(() => save(root, 'nope', { ...o, pages: '10' }), /Нет/);
  assert.deepEqual(save(root, 'a-b', { ...o, pages: '10-11' }), { from: 1, to: 1 });
  writeFileSync(join(root, '.scan/a-b/p0012.ok.txt'), 'вторая'); writeFileSync(join(root, '.scan/a-b/p0014.ok.txt'), 'т');
  assert.throws(() => save(root, 'a-b', { pages: '14' }), /с 12-й/); assert.deepEqual(save(root, 'a-b', { pages: '12' }), { from: 2, to: 2 });
  const s = JSON.parse(readFileSync(join(root, 'works/a-b/source.json'), 'utf8')); assert.equal(s.url, U); assert.equal(s.pages, '10-12'); assert.equal(s.portions, 2);
  assert.deepEqual(scan(root), { errors: [], notes: [], works: {}, texts: { 'a-b': [2, 1] } });
});
test('готовый оригинал не перезаписываем', () => {
  assert.throws(() => save(repo({ 'works/a-b/source.json': `{"url":"${U}","kind":"typed"}`, 'works/a-b/original/001.txt': 'т', '.scan/a-b/p0001.ok.txt': 'т' }), 'a-b', { pages: '1', edition: '1935' }), /целиком/);
});
