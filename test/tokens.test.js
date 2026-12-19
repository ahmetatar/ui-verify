import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorOf, nameColors, readTokens, TokensError } from '../src/tokens.js';
import { fixture } from './helpers.js';

const TOKENS = fixture('tokens/login.tokens.json');

test('colorOf: hex in any length, CSS rgb(), and the DTCG object, as the snapshot writes colors', () => {
  assert.equal(colorOf('#1f6feb'), '#1F6FEB');
  assert.equal(colorOf('#fff'), '#FFFFFF');
  assert.equal(colorOf('#f008'), '#FF000088');
  assert.equal(colorOf('#1F6FEBFF'), '#1F6FEB');
  assert.equal(colorOf('#1F6FEB80'), '#1F6FEB80');
  assert.equal(colorOf('rgba(239, 68, 68, 0.5)'), '#EF444480');
  assert.equal(colorOf({ colorSpace: 'srgb', components: [1, 0, 1], alpha: 1, hex: '#ff00ff' }), '#FF00FF');
  assert.equal(colorOf({ colorSpace: 'srgb', components: [1, 'none', 0], alpha: 0.5 }), '#FF000080');
  assert.equal(colorOf({ colorSpace: 'display-p3', components: [1, 0, 1] }), null);
  for (const notColor of ['16px', '#12345', { colorSpace: 'srgb', components: [2, 0, 0] }, { colorSpace: 'srgb', components: [1, 0] }, 16, null]) {
    assert.equal(colorOf(notColor), undefined, JSON.stringify(notColor));
  }
});

test('readTokens: the color tokens, named by their path, aliases resolved, types inherited', () => {
  assert.deepEqual(readTokens(TOKENS), [
    { name: 'color.white', value: '#FFFFFF' },
    { name: 'color.gray.500', value: '#6B7280' },
    { name: 'color.gray.900', value: '#111827' },
    { name: 'color.blue.600', value: '#1F6FEB' },
    { name: 'color.accent.default', value: '#1F6FEB', variableId: 'VariableID:1:11' },
    { name: 'color.danger.translucent', value: '#EF444480' },
    { name: 'color.text.muted', value: '#6B7280' },
    { name: 'color.brand', value: null },
  ]);
  // No $type anywhere: a token is a color when it holds one.
  assert.deepEqual(readTokens({ a: { $value: '#000' }, b: { $value: 4 } }), [{ name: 'a', value: '#000000' }]);
  // An alias takes the type of what it names.
  assert.deepEqual(readTokens({ c: { $type: 'color', $value: '#000' }, d: { $value: '{c}' } }), [{ name: 'c', value: '#000000' }, { name: 'd', value: '#000000' }]);
  // A token of another type is not a color even when its value reads as one; nor is an alias to it.
  assert.deepEqual(readTokens({ s: { $type: 'string', $value: '#000' }, t: { $value: '{s}' } }), []);
});

test('readTokens: a file it cannot read is a TokensError naming every problem', () => {
  assert.throws(() => readTokens([]), TokensError);
  const broken = {
    color: {
      $type: 'color',
      loop: { $value: '{color.round}' },
      round: { $value: '{color.loop}' },
      lost: { $value: '{color.nowhere}' },
      odd: { $value: 'blue-ish' },
      badId: { $value: '#000', $extensions: { 'com.figma': { variableId: 7 } } },
    },
  };
  assert.throws(() => readTokens(broken), (error) => {
    assert.ok(error instanceof TokensError);
    assert.deepEqual(error.problems, [
      'color.badId: $extensions["com.figma"].variableId must be a string',
      'color.loop: the aliases loop: color.loop → color.round → color.loop',
      'color.round: the aliases loop: color.round → color.loop → color.round',
      'color.lost: names {color.nowhere}, which is not a token',
      'color.odd: "blue-ish" is not a color',
    ]);
    return true;
  });
});

test('nameColors: by variable id first, else by the one token with the value; several tokens give no name', () => {
  const snapshot = fixture('snapshots/login-desktop.recorded.json');
  const report = nameColors(snapshot, readTokens(TOKENS));
  /** @param {string} id */
  const el = (id) => /** @type {any} */ (snapshot.elements[id]);
  assert.equal(el('login-button').fill.token, 'color.accent.default');
  assert.equal(el('login-button').text.color.token, 'color.white');
  assert.equal(el('login-card').fill.token, 'color.white');
  assert.equal(el('login-title').text.color.token, 'color.gray.900');
  assert.equal(el('promo-badge').fill.token, 'color.danger.translucent');
  assert.equal(el('email-field').text.color.token, undefined);
  assert.equal(el('login-title').backdrop.token, 'color.white');
  assert.deepEqual(report.named, [
    'login-card fill #FFFFFF: color.white (value)',
    'login-title backdrop #FFFFFF: color.white (value)',
    'login-title text.color #111827: color.gray.900 (value)',
    'email-field fill #FFFFFF: color.white (value)',
    'login-button fill #1F6FEB: color.accent.default (variable id)',
    'login-button text.color #FFFFFF: color.white (value)',
    'footer-links backdrop #FFFFFF: color.white (value)',
    'promo-badge fill #EF444480: color.danger.translucent (value)',
    'promo-badge text.color #FFFFFF: color.white (value)',
    'legal-text backdrop #FFFFFF: color.white (value)',
  ]);
  assert.deepEqual(report.notes, ['email-field text.color #6B7280: 2 tokens hold it (color.gray.500, color.text.muted); no name']);
});

test('nameColors: an id match whose value differs is named and noted; an id two tokens carry is not named', () => {
  const stale = fixture('snapshots/login-desktop.recorded.json');
  const report = nameColors(stale, [{ name: 'color.accent', value: '#000000', variableId: 'VariableID:1:11' }]);
  assert.equal(/** @type {any} */ (stale.elements['login-button']).fill.token, 'color.accent');
  assert.deepEqual(report.notes, ['login-button fill: color.accent holds #000000; the design #1F6FEB']);

  const twice = fixture('snapshots/login-desktop.recorded.json');
  const both = nameColors(twice, [
    { name: 'a', value: '#1F6FEB', variableId: 'VariableID:1:11' },
    { name: 'b', value: '#1F6FEB', variableId: 'VariableID:1:11' },
  ]);
  assert.equal(/** @type {any} */ (twice.elements['login-button']).fill.token, undefined);
  assert.deepEqual(both.notes, ['login-button fill: 2 tokens carry VariableID:1:11 (a, b); no name']);
});

test('nameColors: no token for an id falls back to the value; unsupported values are left alone', () => {
  const snapshot = fixture('snapshots/login-desktop.recorded.json');
  const report = nameColors(snapshot, [{ name: 'blue', value: '#1F6FEB', variableId: 'VariableID:9:9' }, { name: 'x', value: null }]);
  assert.deepEqual(report.named, ['login-button fill #1F6FEB: blue (value)']);
  assert.deepEqual(/** @type {any} */ (snapshot.elements['hero-image']).fill, { unsupported: 'IMAGE fill' });
});
