import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstFamily, parseColor, parsePx } from '../src/css.js';

test('colors: legacy and modern rgb, srgb, alpha only when not opaque', () => {
  assert.equal(parseColor('rgb(31, 111, 235)'), '#1F6FEB');
  assert.equal(parseColor('rgba(239, 68, 68, 0.5)'), '#EF444480');
  assert.equal(parseColor('rgba(0, 0, 0, 0)'), '#00000000');
  assert.equal(parseColor('rgba(0, 0, 0, 1)'), '#000000');
  assert.equal(parseColor('rgb(31 111 235 / 50%)'), '#1F6FEB80');
  assert.equal(parseColor('rgb(31 111 235)'), '#1F6FEB');
  assert.equal(parseColor('color(srgb 1 0 0.5)'), '#FF0080');
  assert.equal(parseColor('color(srgb 1 0 0 / 0.25)'), '#FF000040');
});

test('colors it cannot read', () => {
  assert.equal(parseColor('oklch(0.6 0.2 260)'), null);
  assert.equal(parseColor('color(display-p3 1 0 0)'), null);
  assert.equal(parseColor('red'), null);
  assert.equal(parseColor('rgb(1, 2)'), null);
});

test('px values', () => {
  assert.equal(parsePx('16px'), 16);
  assert.equal(parsePx('19.5px'), 19.5);
  assert.equal(parsePx('-4px'), -4);
  assert.equal(parsePx('0'), 0);
  assert.equal(parsePx('normal'), 0);
  assert.equal(parsePx('50%'), null);
  assert.equal(parsePx('8px 4px'), null);
});

test('the first font family, unquoted', () => {
  assert.equal(firstFamily('Inter, sans-serif'), 'Inter');
  assert.equal(firstFamily('"Inter Var", Inter'), 'Inter Var');
  assert.equal(firstFamily("'SF Pro', system-ui"), 'SF Pro');
  assert.equal(firstFamily('  Roboto  '), 'Roboto');
});
