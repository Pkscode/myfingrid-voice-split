import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadClerk } from '../public/account.js';

// Owner request (10 December 2026): sign-in uses Voice Split's own dialogs, never Clerk's prebuilt modal, user button,
// account pages or hosted Account Portal.
const HOST = 'fictional-otter-12.clerk.accounts.dev';
const PUBLISHABLE = `pk_test_${Buffer.from(`${HOST}$`).toString('base64')}`;
const PUBLIC = new URL('../public/', import.meta.url);

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : files(path);
    return /\.(?:js|mjs|html)$/.test(entry.name) ? [path] : [];
  });
}

test('no page or script opens, mounts or redirects to Clerk’s own screens, or loads its UI bundle', () => {
  const clerkScreens = /\.\s*(?:open|mount)[A-Z]\w*\s*\(|\.\s*redirectTo\w*\s*\(|\bbuild(?:SignIn|SignUp|UserProfile)Url\b|clerkU[Ii]Ctor|\bClerkUI\b|@clerk\/ui|ui\.browser\.js|accounts\.dev\/sign-in/;
  const found = files(fileURLToPath(PUBLIC)).filter(path => clerkScreens.test(readFileSync(path, 'utf8')));
  assert.deepEqual(found, []);
});

test('Clerk loads headless: only clerk-js from the instance, and load() gets no UI', async () => {
  const appended = [], loads = [];
  const win = {};
  const doc = { createElement: () => ({ dataset: {} }), head: { append(script) { appended.push(script); win.Clerk = { async load(...args) { loads.push(args); } }; script.onload(); } } };
  const clerk = await loadClerk({ publishableKey: PUBLISHABLE, doc, win });
  assert.equal(clerk, win.Clerk);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, `https://${HOST}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`);
  assert.deepEqual(loads, [[]]);
  await loadClerk({ publishableKey: PUBLISHABLE, doc, win });
  assert.equal(appended.length, 1, 'loaded once');
});

test('the sign-in dialog is Voice Split’s own: email, code, new code, other email, and the CAPTCHA slot', () => {
  const html = readFileSync(new URL('index.html', PUBLIC), 'utf8');
  const dialog = html.slice(html.indexOf('<dialog id="signInDialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="signInDialog"')));
  for (const id of ['emailForm', 'signInEmail', 'codeForm', 'signInCode', 'resendCode', 'changeEmail', 'clerk-captcha', 'signInError']) assert.match(dialog, new RegExp(`id="${id}"`), id);
  assert.match(html, /<dialog id="profileDialog"/);
});
