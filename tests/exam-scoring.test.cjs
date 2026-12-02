const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const helper = html.match(/function examScorePercent\\(points,\\s*maxPoints,\\s*fallback\\)\\s*\\{[\\s\\S]*?\\n\\}/);
assert.ok(helper, 'public/index.html must define examScorePercent');

const resultStart = html.indexOf('function result(E){');
const resultEnd = html.indexOf('function ', resultStart + 20);
assert.notEqual(resultStart, -1, 'result(E) must exist');
const resultBody = html.slice(resultStart, resultEnd > -1 ? resultEnd : undefined);
assert.match(
  resultBody,
  /examScorePercent\\(E\\.points,\\s*E\\.maxPoints,\\s*E\\.ok\\/T\\*100\\)/,
  'result(E) must convert accumulated points to a percentage'
);

const sandbox = {};
vm.runInNewContext(helper[0] + '\\nthis.examScorePercent = examScorePercent;', sandbox);
const scorePercent = sandbox.examScorePercent;

test('80 points out of 100 are displayed as 80%, not 1%', () => {
  assert.equal(scorePercent(80, 100, 0), 80);
});

test('the passing threshold remains exactly 70%', () => {
  assert.equal(scorePercent(70, 100, 0), 70);
  assert.equal(scorePercent(69, 100, 0), 69);
});

test('partial-credit exams calculate the weighted percentage', () => {
  assert.equal(scorePercent(90, 120, 0), 75);
});

test('zero or invalid denominators safely use the fallback', () => {
  assert.equal(scorePercent(0, 0, 80), 80);
  assert.equal(scorePercent(0, Number.NaN, 70), 70);
});

test('percentage is clamped to the valid 0-100 range', () => {
  assert.equal(scorePercent(150, 100, 0), 100);
  assert.equal(scorePercent(-5, 100, 0), 0);
});
