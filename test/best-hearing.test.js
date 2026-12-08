import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestHearing, hearingScore, nameVariants } from '../public/best-hearing.js';

const flatmates = [nameVariants('Rahul Sharma'), nameVariants('Rahul Singh'), nameVariants('Priya'), nameVariants('Neha')];
test('the hearing naming the most known people (and a number) wins; the first hearing wins ties', () => {
  assert.equal(bestHearing(['near paid 600 for dinner', 'Neha paid 600 for dinner'], flatmates), 1);
  assert.equal(bestHearing(['Priya and near split 900', 'Priya and Neha split 900', 'Priya and Neha split'], flatmates), 1);
  assert.equal(bestHearing(['Neha paid six hundred', 'Neha paid sex hundred'], flatmates), 0, 'number words count');
  assert.equal(bestHearing(['Neha paid 600', 'neha paid 600'], flatmates), 0, 'case alone is a tie');
  assert.equal(bestHearing(['Rahul paid 500', 'Rahul Sharma paid 500'], flatmates), 0, 'two people sharing a first name still count once each');
  assert.equal(bestHearing([], flatmates), 0);
});
test('names match whole words in any script; short names and partial words do not count', () => {
  assert.equal(hearingScore('Nehaa paid', flatmates), 0);
  assert.equal(hearingScore('Rahul Sharma ne 500 diye', flatmates), 2 * 2 + 1, 'both Rahuls answer to "Rahul"');
  assert.equal(hearingScore('नेहा ने ६०० दिए', [nameVariants('नेहा')]), 3);
  assert.equal(hearingScore('Al paid', [nameVariants('Al')]), 0);
  assert.equal(hearingScore('Sharma ji ne paanch sau diye', [nameVariants('Sharma Traders', ['Sharma ji'])]), 3);
  assert.deepEqual(nameVariants('Sharma Traders', ['Sharma ji', 'Sharma']), ['Sharma Traders', 'Sharma', 'Sharma ji']);
});
