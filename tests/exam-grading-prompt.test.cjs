const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const start = html.indexOf('const OPEN_EVAL_PROMPT=');
const end = html.indexOf('function questionOpen(E){', start);
assert.notEqual(start, -1, 'OPEN_EVAL_PROMPT must exist');
assert.notEqual(end, -1, 'questionOpen(E) must follow the evaluation prompt');
const prompt = html.slice(start, end);

test('grader prioritizes meaning and reasoning over literal matching', () => {
  assert.match(prompt, /EVALUÁ EL SIGNIFICADO Y EL RAZONAMIENTO, NO LA COINCIDENCIA DE PALABRAS/);
  assert.match(prompt, /No compares la respuesta del estudiante palabra por palabra/);
});

test('grader accepts paraphrases, synonyms, examples and equivalent explanations', () => {
  assert.match(prompt, /Aceptá paráfrasis, sinónimos, vocabulario cotidiano, ejemplos propios, analogías y explicaciones equivalentes/);
});

test('model answer is guidance, not the only acceptable wording', () => {
  assert.match(prompt, /La respuesta orientativa es una guía/);
  assert.match(prompt, /no como respuesta única/);
});

test('short answers are not penalized for omitting details not requested', () => {
  assert.match(prompt, /No penalices la omisión de detalles que la pregunta no solicita/);
  assert.match(prompt, /una definición equivalente y suficiente merece una puntuación alta/);
});
