import { isReservedMemberName } from './language.js';

export function addMemberNames(existing, text) {
  const names = [...existing, ...text.split(/[,\r\n]+/u).map(name => name.normalize('NFKC').replace(/\s+/gu, ' ').trim()).filter(Boolean)];
  if (names.length > 20) throw Error('A group can have up to 20 members.');
  if (names.some(name => name.length > 60)) throw Error('Keep each member name to 60 characters.');
  if (new Set(names.map(name => name.toLowerCase())).size !== names.length) throw Error('That name is already added. Use full names for different people.');
  if (names.some(isReservedMemberName)) throw Error('Use member names instead of I, me, you or everyone.');
  return names;
}
