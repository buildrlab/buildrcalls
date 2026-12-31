'use strict';
// Looks for anything that would stop the next call being recorded, early enough to put it right.
const MB_PER_HOUR = { small: 270, standard: 580, high: 1600 };
const size = mb => mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.max(0, Math.round(mb))} MB`;

// facts: { platform, screenAccess, freeMb, folder, folderOk, online, onBattery }. Returns [{ text, fix }], worst first.
// fix names what the button beside it should do: 'screen', 'folder' or nothing.
function problems(call, prefs, facts) {
  const found = [], add = (text, fix = '') => found.push({ text, fix });
  if (call.record === false) return found;
  const needMb = 500 + MB_PER_HOUR[prefs.quality] * (call.duration + prefs.overrunMinutes) / 60;
  if (call.capture === 'screen' && ['denied', 'restricted', 'not-determined'].includes(facts.screenAccess)) add('macOS has not allowed BuildrCalls to record your screen. Allow it, then quit and reopen BuildrCalls.', 'screen');
  if (facts.freeMb < needMb) add(`Only ${size(facts.freeMb)} of disk space is free. This call could need ${size(needMb)}.`);
  if (!facts.folderOk) add('Your recordings folder is not available. Reconnect its drive or start Google Drive, or the recording will be saved in your Videos folder instead.', 'folder');
  if (!facts.online) add('This computer is not connected to the internet.');
  if (facts.onBattery) add('This computer is running on its battery. Plug it in so it does not run out during the call.');
  return found;
}
// What the app's own call window is called, so that only it need be recorded. The other windows of the same app, such
// as Zoom's home screen or Teams' chat, must not match.
const CALL_WINDOWS = {
  Zoom: [/\bzoom (meeting|webinar)\b/i],
  'Google Meet': [/^meet\s*[-–—:]/i, /\b[a-z]{3}-[a-z]{4}-[a-z]{3}\b/],
  'Microsoft Teams': [/^(?!(activity|chat|calendar|calls|teams|files|apps|onedrive|people|communities)\b).+\|\s*microsoft teams/i],
  Webex: [/\bwebex (meeting|webinar|event)s?\b/i, /^meeting .*webex/i],
  GoTo: [/\bgoto ?(meeting|webinar|training)?\b/i]
};
const findCallWindow = (platform, windows) => (CALL_WINDOWS[platform] || []).flatMap(p => windows.filter(w => p.test(w.name)))[0] || null;
module.exports = { problems, findCallWindow };
