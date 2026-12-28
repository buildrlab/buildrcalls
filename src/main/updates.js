'use strict';
// The downloads are not signed, so macOS will not let them update themselves. This only says that a newer one exists.
const numbers = version => String(version).replace(/^v/, '').split('.').map(Number);
function isNewer(candidate, current) {
  const a = numbers(candidate), b = numbers(current);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}
async function newerRelease(current, fetch) {
  const response = await fetch('https://api.github.com/repos/buildrlab/buildrcalls/releases/latest', { headers: { accept: 'application/vnd.github+json' } });
  if (!response.ok) return null;
  const { tag_name: tag } = await response.json();
  return tag && /^v?\d+\.\d+\.\d+$/.test(tag) && isNewer(tag, current) ? tag.replace(/^v/, '') : null;
}
module.exports = { isNewer, newerRelease };
