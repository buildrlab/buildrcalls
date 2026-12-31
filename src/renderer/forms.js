import { h, app, act, request, dialog, toast, dateKey, time, REPEAT_NAMES } from './ui.js';
const LENGTHS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240];
const field = (label, input, hint) => h('label', {}, h('span', {}, label), input, hint && h('small', {}, hint));

export function callForm(call, date) {
  const { defaults, platforms, timezone } = app.state, series = call && app.state.series.find(s => s.id === call.seriesId);
  const nextHour = new Date(Math.ceil((Date.now() + 60000) / 3600000) * 3600000).toISOString();
  const today = dateKey(Date.now()), day = call ? dateKey(call.start) : date && date >= today ? date : today;
  const usual = defaults.time || '19:00', start = call ? time(call.start) : day === today && usual <= time(Date.now()) ? time(nextHour) : usual;
  const title = h('input', { required: true, maxlength: 100, value: call?.title || '', placeholder: 'Ecommerce weekly call' });
  const url = h('input', { required: true, type: 'url', value: call?.url || '', placeholder: 'https://' });
  const dates = h('input', { type: 'date', required: true, value: !call && day === today && start < time(Date.now()) ? dateKey(nextHour) : day }), at = h('input', { type: 'time', required: true, value: start });
  const lengths = [...new Set([...LENGTHS, call?.duration || defaults.duration || 60])].sort((a, b) => a - b);
  const duration = h('select', { value: String(call?.duration || defaults.duration || 60) }, lengths.map(n => h('option', { value: n }, n < 60 ? `${n} minutes` : n === 60 ? '1 hour' : `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ''}`)));
  const repeat = h('select', { value: series?.repeat || '' }, Object.entries(REPEAT_NAMES).filter(([k]) => k || !series).map(([k, v]) => h('option', { value: k }, v)));
  const platform = h('input', { list: 'platforms', maxlength: 60, value: call?.platform || '', placeholder: 'Worked out from the link' }), names = h('datalist', { id: 'platforms' }, platforms.map(p => h('option', { value: p })));
  const pick = (value, label, note) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'capture', value }), h('span', {}, h('strong', {}, label), h('small', {}, note)));
  const capture = h('fieldset', {}, h('legend', {}, 'What to do'),
    pick('window', 'Open it in BuildrCalls and record that window', 'Records only the call, even while you use other apps. Several calls can record at once.'),
    pick('screen', 'Open it in my browser and record my main screen', 'For Zoom, Meet and Teams. Everything on that screen is recorded.'),
    pick('app', 'Open it in my browser and record only its window', 'For the same apps, but nothing else on your screen is recorded. Waits until you have joined. New, so try it on a call that matters less first.'),
    pick('none', 'Just open it on time', 'Nothing is recorded.'));
  const choose = value => { capture.querySelector(`[value=${value}]`).checked = true; };
  choose(call ? (call.record === false ? 'none' : call.windowOnly ? 'app' : call.capture || 'window') : 'window');
  let touched = Boolean(call), named = Boolean(call?.platform);
  capture.addEventListener('change', () => { touched = true; warn(); });
  platform.addEventListener('input', () => { named = Boolean(platform.value); });
  const problem = h('p', { class: 'form-error', role: 'alert' }), clash = h('p', { class: 'note warn', hidden: true });
  const values = () => { const how = capture.querySelector(':checked').value; return { id: call?.id, title: title.value, url: url.value, date: dates.value, time: at.value, duration: Number(duration.value), repeat: repeat.value, platform: platform.value, capture: ['screen', 'app'].includes(how) ? 'screen' : 'window', windowOnly: how === 'app', record: how !== 'none' }; };
  const warn = async () => { const other = await request('clash', values()).catch(() => ''); clash.hidden = !other; clash.textContent = other ? `This overlaps with “${other}”. Only one call in your browser or another app can record at a time, so set one of them to open in BuildrCalls.` : ''; };
  const suit = async () => { if (!url.value) return; const known = await request('identify', url.value); if (!named) platform.value = known.platform; if (!touched) choose(known.capture); warn(); };
  url.addEventListener('change', suit); for (const el of [dates, at, duration]) el.addEventListener('change', warn);

  const invite = h('textarea', { rows: 3, placeholder: 'Paste the invitation email or message here' });
  const read = act(async () => {
    const found = await request('invite', invite.value);
    if (found.title && !title.value) title.value = found.title;
    if (found.url) { url.value = found.url; await suit(); }
    if (found.date) { dates.value = found.date; at.value = found.time; }
    if (found.duration) { if (![...duration.options].some(o => Number(o.value) === found.duration)) duration.append(h('option', { value: found.duration }, `${found.duration} minutes`)); duration.value = found.duration; }
    const missing = [!found.url && 'the link', !found.date && 'the time'].filter(Boolean);
    toast(missing.length ? `Filled in what was there. Please add ${missing.join(' and ')}.` : 'Filled in. Please check the time before saving.');
  });
  const save = scope => async () => {
    problem.textContent = '';
    try { const { clash: other } = await request('saveCall', { ...values(), scope }); box.close(); toast(other ? `Saved, but it overlaps with “${other}” and only one of them can record.` : 'Saved to your calendar.', other ? 'error' : ''); }
    catch (error) { problem.textContent = error.message; }
  };
  const form = h('form', { onsubmit: event => { event.preventDefault(); save(series ? 'one' : undefined)(); } },
    !call && h('details', { class: 'paste' }, h('summary', {}, 'Fill in from an invitation'), invite, h('button', { type: 'button', onclick: read }, 'Read it')),
    field('Name', title), field('Join link', url),
    h('div', { class: 'row' }, field('Date', dates), field('Time', at, timezone === 'Etc/GMT' ? 'GMT' : timezone.replaceAll('_', ' ')), field('Length', duration)),
    h('div', { class: 'row' }, field('Repeat', repeat), field('Platform', platform)), names,
    capture, clash, problem,
    h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => box.close() }, 'Cancel'),
      series && h('button', { type: 'button', onclick: () => { if (form.reportValidity()) save('series')(); } }, 'Save this and later'),
      h('button', { class: 'primary' }, series ? 'Save this call only' : call ? 'Save changes' : 'Add to calendar')));
  const box = dialog(call ? 'Change this call' : 'Add a call', form);
  (call ? title : url).focus(); if (call) warn();
}

export function recordForm() {
  const url = h('input', { type: 'url', placeholder: 'https:// (leave empty to record your screen)' }), title = h('input', { maxlength: 100, placeholder: 'What is it?' });
  const length = h('select', { value: '60' }, [30, 60, 90, 120, 180, 240].map(n => h('option', { value: n }, n < 60 ? `${n} minutes` : `${n / 60} ${n === 60 ? 'hour' : 'hours'}`))), problem = h('p', { class: 'form-error', role: 'alert' });
  const what = h('select', {}, h('option', { value: '' }, 'My whole main screen')), area = field('What to record', what, 'One window keeps everything else private. Leave it open, not minimised. The sound is everything this computer plays.');
  request('windows').then(list => what.append(...list.map(w => h('option', { value: w.id }, w.name.slice(0, 70))))).catch(() => {});
  url.addEventListener('input', () => { area.hidden = Boolean(url.value.trim()); });
  const go = h('button', { class: 'primary' }, 'Start recording');
  const form = h('form', { onsubmit: async event => { event.preventDefault(); problem.textContent = ''; go.disabled = true; try { await request('recordNow', { url: url.value.trim(), windowId: url.value.trim() ? '' : what.value, title: title.value, minutes: Number(length.value) }); box.close(); } catch (error) { problem.textContent = error.message; } go.disabled = false; } },
    field('Link to the call', url, 'It opens and starts recording straight away.'), area, field('Name', title), field('Stop after', length, 'It carries on if people are still talking.'), problem,
    h('p', { class: 'note' }, 'Make sure everyone who needs to agree to being recorded has done so.'),
    h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => box.close() }, 'Cancel'), go));
  const box = dialog('Record now', form); url.focus();
}

// For a call whose own window was not recognised: the person points at it.
export function windowPicker(call) {
  const list = h('div', { class: 'card list' }, h('p', { class: 'muted pad' }, 'Looking…')), box = dialog('Which window is the call in?', h('div', {}, list));
  request('windows').then(all => list.replaceChildren(...(all.length ? all.map(w => h('button', { class: 'item', onclick: act(async () => { await request('recordNow', { id: call.id, windowId: w.id }); box.close(); }, 'Recording that window.') }, h('strong', {}, w.name))) : [h('p', { class: 'muted pad' }, 'No other windows are open. Join the call first, then try again.')])), e => list.replaceChildren(h('p', { class: 'form-error pad' }, e.message)));
}
