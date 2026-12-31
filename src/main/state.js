'use strict';
// The shape of calls.json: what a new install starts with, and how older versions are brought up to date.
const { identify, httpsLink } = require('./links');
const { isTimeZone } = require('./time');
const PREFS = {
  leadMinutes: 5, quality: 'standard', playAloud: true, microphone: false, overrunMinutes: 30, recordingFolder: '',
  autoTranscribe: true, slides: true, skipQuiet: false, bookmarkKey: true, keepVideoDays: 0, autoSummarise: true, aiModel: 'claude-opus-5-6',
  keepAwake: true, runInBackground: true, openAtLogin: false, notifications: true, checkUpdates: true
};
const CHOICES = { keepVideoDays: [0, 30, 90, 180, 365], quality: ['small', 'standard', 'high'], leadMinutes: [1, 2, 5, 10, 15], overrunMinutes: [0, 15, 30, 60, 120], aiModel: ['claude-opus-5-6', 'claude-sonnet-5-6'] };

function fresh(zone) { return { version: 2, timezone: isTimeZone(zone) ? zone : 'Etc/GMT', defaults: { time: '19:00', duration: 60 }, calls: [], series: [], feeds: [], prefs: { ...PREFS } }; }
function setPref(prefs, key, value) {
  if (!Object.hasOwn(PREFS, key) || key === 'recordingFolder') throw Error('Unknown setting');
  if (typeof value !== typeof PREFS[key] || (CHOICES[key] && !CHOICES[key].includes(value))) throw Error('That setting is not valid');
  prefs[key] = value;
}
function upgrade(data, zone) {
  const next = { ...fresh(zone), ...data, version: 2, prefs: { ...PREFS, ...data.prefs } };
  if (!isTimeZone(next.timezone)) next.timezone = fresh(zone).timezone;
  if (data.version === 2) return next;
  if (typeof data.recordingFolder === 'string') next.prefs.recordingFolder = data.recordingFolder;
  delete next.recordingFolder; delete next.transcription;
  next.defaults = { time: data.defaults?.time || '19:00', duration: data.defaults?.duration || 60 };
  next.calls = data.calls.map(c => {
    // Version 0.1 opened every link but WebinarJam's in the browser and recorded the screen. Upcoming calls now use
    // whichever way suits the platform.
    const call = { ...c, capture: identify(c.url || '').capture };
    delete call.webinarPlayback; delete call.audioCheck;
    return call;
  });
  return next;
}
// Checks the schedule form. Returns the fields of a call, or throws a message to show beside the form.
function callFields(form) {
  const title = String(form.title || '').trim().slice(0, 100), duration = Number(form.duration);
  if (!title) throw Error('Please give the call a name.');
  const url = httpsLink(form.url);
  if (!Number.isFinite(duration) || duration < 5 || duration > 720) throw Error('Please choose a length between 5 minutes and 12 hours.');
  return { title, url, platform: String(form.platform || '').trim().slice(0, 60) || identify(url).platform, duration, capture: form.capture === 'screen' ? 'screen' : 'window', windowOnly: form.capture === 'screen' && Boolean(form.windowOnly), record: form.record !== false };
}
module.exports = { PREFS, CHOICES, fresh, setPref, upgrade, callFields };
