const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

test('exam mix chooses at least three distinct formats when the item supports them', () => {
  const start = html.indexOf('function examFormat(q){');
  const end = html.indexOf('\nfunction buildTemas(', start);
  assert.notEqual(start, -1, 'examFormat(q) must exist');
  assert.notEqual(end, -1, 'exam mix helpers must appear before buildTemas');
  const sandbox = {};
  vm.runInNewContext(html.slice(start, end) + '\nthis.examFormat=examFormat;this.buildExamMix=buildExamMix;', sandbox);
  const source = [
    {id:'mc-1',k:'a',q:'Select one'},
    {id:'vf-1',k:'o',mode:'vf',q:'True or false'},
    {id:'short-1',k:'o',mode:'short',q:'Short answer'},
    {id:'pair-1',k:'p',q:'Match pairs'},
    {id:'order-1',k:'h',q:'Order items'},
    {id:'dev-1',k:'o',mode:'development',q:'Develop'}
  ];
  const result = sandbox.buildExamMix(source, 5, 3);
  assert.equal(result.length, 5);
  assert.ok(new Set(result.map(sandbox.examFormat)).size >= 3);
  assert.equal(new Set(result.map(q=>q.id)).size, 5);
});

test('AI exam prompt offers the modalities listed in the UNCA mechanism', () => {
  const start = html.indexOf('const Q_PROMPT=');
  const end = html.indexOf('function validAi(', start);
  assert.notEqual(start, -1, 'Q_PROMPT must exist');
  const prompt = html.slice(start, end);
  for (const type of ['selección simple','selección múltiple','verdadero o falso','respuesta breve','completación','pareo','jerarquización','estudio de caso','desarrollo']) {
    assert.ok(prompt.toLowerCase().includes(type), 'missing exam modality: '+type);
  }
  assert.match(prompt, /UN ÍTEM INDEPENDIENTE/);
  assert.match(prompt, /al menos tres modalidades/i);
});

test('AI validator accepts multiple selection, matching and ordering item formats', () => {
  const start = html.indexOf('function validAi(');
  const end = html.indexOf('\nasync function aiStructure(', start);
  assert.notEqual(start, -1);
  const validator = html.slice(start, end);
  assert.match(validator, /ty==='multi'/);
  assert.match(validator, /ty==='pareo'/);
  assert.match(validator, /ty==='jerarquia'/);
});

test('frontend has dedicated renderers for objective matching, ordering and multiple choice', () => {
  assert.match(html, /function questionMulti\(E\)/);
  assert.match(html, /function questionPairs\(E\)/);
  assert.match(html, /function questionOrder\(E\)/);
  assert.match(html, /if\(q\.k==='m'\)return questionMulti\(E\)/);
  assert.match(html, /if\(q\.k==='p'\)return questionPairs\(E\)/);
  assert.match(html, /if\(q\.k==='h'\)return questionOrder\(E\)/);
});

test('existing topics can be upgraded to the new mixed-exam version', () => {
  assert.match(html, /EXAM_QUESTION_VERSION\s*=\s*2/);
  assert.match(html, /examVersion/);
  assert.match(html, /ensureExamVersion/);
});
