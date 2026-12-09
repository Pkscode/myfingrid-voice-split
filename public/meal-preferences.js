// Drinks and diet settings per group (receipt plan S3, approved 10 December 2026), used only to pre-fill who shares a
// line on an itemized bill. Saved in the Personal ledger as state.preferences[groupId][memberId] = {alcohol, diet},
// only when the person keeps "Remember …" ticked on a bill they confirm. Defaults: no alcohol, non-veg.
export const DEFAULT_PREFERENCE = Object.freeze({ alcohol: false, diet: 'nonveg' });

const valid = value => value && typeof value === 'object' && Object.keys(value).sort().join() === 'alcohol,diet' && typeof value.alcohol === 'boolean' && ['veg', 'nonveg'].includes(value.diet);

export function preferencesFor(state, group) {
  const saved = state.preferences?.[group.id] ?? {};
  return Object.fromEntries(group.members.map(member => [member.id, { ...(saved[member.id] ?? DEFAULT_PREFERENCE) }]));
}

// Keeps only members of the group whose setting differs from the default, so an all-default group stores nothing.
export function rememberPreferences(state, groupId, preferences) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) throw new Error('Choose an existing group.');
  const kept = {};
  for (const member of group.members) {
    const value = preferences?.[member.id];
    if (value === undefined) continue;
    if (!valid(value)) throw new Error('These drinks and veg settings are invalid.');
    if (value.alcohol !== DEFAULT_PREFERENCE.alcohol || value.diet !== DEFAULT_PREFERENCE.diet) kept[member.id] = { alcohol: value.alcohol, diet: value.diet };
  }
  const { [groupId]: _old, ...others } = state.preferences ?? {};
  const next = Object.keys(kept).length ? { ...others, [groupId]: kept } : others;
  if (JSON.stringify(next) === JSON.stringify(state.preferences ?? {})) return state;
  return { ...state, preferences: next };
}

export function validatePreferences(state) {
  if (state.preferences === undefined) return;
  const value = state.preferences;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Saved drinks and veg settings are invalid.');
  for (const [groupId, members] of Object.entries(value)) {
    const group = state.groups.find(g => g.id === groupId);
    if (!group || !members || typeof members !== 'object' || Array.isArray(members) || !Object.keys(members).length) throw new Error('Saved drinks and veg settings are invalid.');
    for (const [memberId, preference] of Object.entries(members)) {
      if (!group.members.some(m => m.id === memberId) || !valid(preference)) throw new Error('Saved drinks and veg settings are invalid.');
    }
  }
}
