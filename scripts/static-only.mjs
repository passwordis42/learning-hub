// These former integration entry points must not ship in the course bundle.
export const excludedAssets = new Set([
  'assistant-memory.mjs', 'bailian-list.mjs', 'public-bailian.mjs',
  'public-bailian-config.js', 'settings.js', 'coach-direct.js',
  'coach-direct.test.mjs', 'credential-mode.js', 'parent-config.js', 'followup.js',
]);
