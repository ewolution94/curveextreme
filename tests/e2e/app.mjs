// What Folio's browser-test runner needs to know about CurveExtreme (folio/e2e/README.md). From development/:
//   node folio/e2e/run.mjs curveextreme      [--grep words] [--browser webkit]
// Local only, never in CI. The engine, the wire and the rooms are tested in tests/*.mjs; here is what only
// shows in a browser.
import assert from 'node:assert/strict';
import { decode, encode } from '../../shared/wire.mjs';
import { DOWN, UP } from '../../shared/protocol.mjs';
import { CLASSIC } from '../../shared/feel.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let count = 0;
/** Somebody: what a page keeps as `cx-me`, and what the server is told. */
const person = (name, i) => ({ id: `p-e2e${String(++count).padStart(8, '0')}`, secret: `s-e2e${String(count).padStart(10, '0')}`, name, colour: '', avatar: [i % 14, (i * 3 + 1) % 14, (i * 5 + 2) % 24] });
/** A line to a room, as a page holds one: everything it heard, and the room as it stands. */
async function line(base, code, who) {
  const res = await fetch(`${base}/api/rooms${code ? `/${code}/seats` : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(who) });
  const seat = await res.json();
  if (!res.ok) throw new Error(`a seat: ${res.status} ${seat.code}`);
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?session=${seat.session}`);
  ws.binaryType = 'arraybuffer';
  const me = { who, code: seat.code, view: null, round: null, heard: [], ws, closed: null, send: (type, payload = {}) => ws.send(encode([type, payload])) };
  ws.addEventListener('close', (e) => (me.closed = e.code));
  ws.addEventListener('message', (e) => {
    const [type, payload] = decode(new Uint8Array(e.data));
    me.heard.push([type, payload]);
    if (payload?.view) me.view = payload.view;
    if (type === DOWN.ROUND_START) me.round = payload;
  });
  // The server hears from it, like from a page.
  const ping = setInterval(() => (me.closed === null ? me.send(UP.PING, [performance.now()]) : clearInterval(ping)), 5000);
  ping.unref();
  for (let i = 0; !me.view && i < 200; i++) await wait(20);
  return me;
}
/** Rounds that last: slow, and a while before they start. */
const SLOW = { ...CLASSIC, stillTime: 5, freeTime: 5, speed: 30, fieldBase: 450 };
/** Rounds that are over in a moment. */
const QUICK = { ...CLASSIC, stillTime: 0, freeTime: 0, lingerTime: 0, speed: 400, fieldBase: 150 };
async function table(base, { people = ['Anna', 'Ben', 'Cem'], settings, start = false } = {}) {
  const seats = [];
  for (const [i, name] of people.entries()) seats.push(await line(base, seats[0]?.code, person(name, i)));
  if (settings) seats[0].send(UP.SETTINGS, settings);
  if (start) seats[0].send(UP.START);
  for (let i = 0; start && !seats[0].round && i < 200; i++) await wait(20);
  return { code: seats[0].code, seats };
}
/** What the device of someone at a table keeps. */
const seatOf = (tb, i = 0) => ({ 'cx-me': JSON.stringify(tb.seats[i].who), 'cx-rooms': JSON.stringify({ [tb.code]: Date.now() }), 'ewo:name': '' });
/** A page of someone at a table: it takes over their line. */
async function at(t, tb, i = 0, options = {}) {
  const page = await t.page({ storage: seatOf(tb, i), ...options });
  await page.goto(`${options.base ?? t.base}/${tb.code}`);
  await page.locator('.lobby, .arena, .final, .waiting').first().waitFor({ timeout: 15_000 });
  await settled(page);
  return page;
}
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const SIDEWAYS = { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true };
const settings = (page) => page.locator('ewo-settings-button button').first();
const middle = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const kept = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
/** A new screen takes no taps for its first half second (App.svelte, settle): a person's pause. */
const settled = (page) => page.waitForTimeout(600);
const FIELD = '.arena .field canvas';
const START = '.lobby .go .btn.primary';
const keyboard = async (page) => {
  await page.getByRole('button', { name: /Set up the seats|Plätze einrichten/ }).click();
  await page.locator('.setup .seat').first().waitFor();
  await settled(page);
};

export default {
  seed: { 'cx-me': JSON.stringify({ id: 'p-e2e-visitor-0001', secret: 's-e2e-visitor-0001', name: 'Anna', colour: '#ffe53b', avatar: [1, 2, 3] }), 'curveextreme:guide': '1' },
  themes: ['dark'],
  async setup({ base }) {
    const people = ['Anna', 'Benedikt der Große', 'Christiane-Marie W.', 'Wilhelmine Weiß', 'Ben', 'Cem'];
    const all = Object.fromEntries(await Promise.all(Object.entries({
      lobby: { people, settings: { type: 'teams', teams: 3 } }, custom: { people: ['Anna', 'Ben'], settings: { mode: 'custom', target: 40 } }, guest: { people }, empty: { people: ['Anna'] },
      game: { people, start: true, settings: { feel: SLOW, target: 500 } }, teams: { people, start: true, settings: { feel: SLOW, type: 'teams', teams: 2, teamTarget: 50 } },
      end: { people, start: true, settings: { feel: QUICK, target: 5 } }, endTeams: { people, start: true, settings: { feel: QUICK, type: 'teams', teams: 2, teamTarget: 1 } },
    }).map(async ([k, o]) => [k, await table(base, o)])));
    for (const k of ['end', 'endTeams']) for (let i = 0; all[k].seats[0].view.phase !== 'results' && i < 600; i++) await wait(50);
    return all;
  },
  // The runner's checks open the pages many at a time, so each visit is a person of its own: someone who watches
  // what the setup's people do. The tests below take the players' and the host's part.
  align: ['.bar', 'main'],
  pages: [
    { name: 'home', path: '/', ready: '.home form.joinform' },
    { name: 'join', path: (d) => `/${d.empty.code}`, ready: '.join h1', offline: false },
    { name: 'no such room', path: '/QQQQ', ready: '.join .gone', offline: false },
    { name: 'the shared keyboard', path: '/', ready: '.home form.joinform', then: keyboard, offline: false },
  ],
  storage: [
    { key: 'cx-progress', value: { xp: 320, stats: { games: 12, wins: 4, rounds: 80, roundsSurvived: 20, points: 280, kills: 30, deaths: 60, powerups: 44, gaps: 5, turnsLeft: 900, turnsRight: 880, distance: 12000, longestRound: 41.5 } }, precious: true },
    { key: 'cx-prefs', value: { v: 3, sound: true, seatKeys: [['KeyQ', 'KeyW'], ['KeyO', 'KeyP']] } },
    { key: 'cx-rooms', value: { ABCD: 1798000000000 } },
    { key: 'cx-me', value: { id: 'p-0123456789abcdef', secret: 's-0123456789abcdef', name: 'Anna', colour: '#ffe53b', avatar: [1, 2, 3] } },
  ],
  sheets: [
    { name: 'settings', opener: settings },
    { name: 'your stats', opener: (page) => page.locator('button.level') },
  ],
  tests: {
    'a game by hand: a room, a friend, a round, the end, back to the room': async (t) => {
      const page = await t.page();
      await page.goto(t.base);
      await page.getByRole('button', { name: 'New room' }).click();
      await page.locator('.lobby .code').waitFor();
      const code = (await page.locator('.lobby .code').textContent()).trim();
      const ben = await line(t.base, code, person('Ben', 1));
      await page.locator('.player', { hasText: 'Ben' }).waitFor();
      await settled(page);
      await page.getByRole('radio', { name: 'Your own' }).click();
      const target = page.locator('input[type=number]');
      await target.fill('1');
      await target.press('Tab');
      await page.locator(START).click();
      await page.locator(FIELD).first().waitFor();
      await t.until(() => ben.round, 'the first round');
      await settled(page);
      await page.locator('.board .row').nth(1).waitFor();
      await page.keyboard.down('ArrowLeft');
      await t.until(() => ben.heard.some(([type, p]) => type === DOWN.ACTION_ADD && p[5] === -1), 'the turn at Ben’s');
      await page.keyboard.up('ArrowLeft');
      await t.until(() => ben.heard.some(([type, p]) => type === DOWN.ACTION_ADD && p[5] === 0), 'the release at Ben’s');
      await settings(page).click();
      await page.getByRole('button', { name: 'End the game' }).click();
      await page.waitForTimeout(600);
      await page.getByRole('button', { name: 'Yes, end it' }).click();
      await page.locator(START).waitFor();
      ben.ws.close();
    },
    'the end: the winner, the points, and a double tap on “Back to the room” starts nothing': async (t) => {
      const tb = await table(t.base, { people: ['Anna', 'Ben', 'Cem'], start: true, settings: { feel: QUICK, target: 1 } });
      await t.until(() => tb.seats[1].view.phase === 'results', 'the end', 30_000);
      const page = await at(t, tb, 0, PHONE);
      const back = page.getByRole('button', { name: 'Back to the room' });
      await back.waitFor();
      assert.equal(await page.locator('.standings li').count(), 3);
      await page.waitForTimeout(600);
      await back.click();
      const start = page.locator(START);
      await start.waitFor();
      // The second tap, wherever the new button is.
      await start.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.mouse.click(...(await middle(start)));
      await page.waitForTimeout(500);
      assert.equal(tb.seats[1].view.phase, 'lobby');
      await page.waitForTimeout(300);
      await start.click();
      await t.until(() => tb.seats[1].view.phase === 'playing', 'the next game');
    },
    'the host reloads the room and is still the host': async (t) => {
      const tb = await table(t.base, { settings: { type: 'teams', teams: 2 } });
      const page = await at(t, tb);
      await page.locator(START).waitFor();
      await page.locator('.player.me').click();
      await page.locator('ewo-sheet[open] ewo-segmented').getByRole('radio', { name: 'Team 2' }).click();
      await t.until(() => tb.seats[1].view.members.find((m) => m.name === 'Anna').team === 1, 'Anna in team 2');
      await page.reload();
      await page.locator('.lobby .code').waitFor();
      await page.waitForTimeout(500);
      assert.equal(tb.seats[1].view.host, tb.seats[0].who.id, 'someone else is the host now');
      assert.equal(tb.seats[1].view.members.find((m) => m.name === 'Anna').team, 1, 'and in another team');
      assert.ok(await page.locator(START).isVisible());
    },
    'the host leaves: the next one is the host at once': async (t) => {
      const tb = await table(t.base);
      const page = await at(t, tb);
      await page.locator(START).waitFor();
      await page.locator('.bar a.home').click();
      await page.locator('.home form.joinform').waitFor();
      await t.until(() => tb.seats[1].view.host === tb.seats[1].who.id, 'Ben as host', 3000);
      assert.equal(tb.seats[1].view.members.length, 2);
    },
    'leaving from the end leads to the start page': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: QUICK, target: 1 } });
      await t.until(() => tb.seats[1].view.phase === 'results', 'the end', 30_000);
      const page = await at(t, tb);
      await page.getByRole('button', { name: 'Leave the room' }).click();
      await page.locator('.home form.joinform').waitFor({ timeout: 4000 });
      assert.equal(new URL(page.url()).pathname, '/');
    },
    'a slow server doesn’t cost you your room': async (t) => {
      const tb = await table(t.base);
      const page = await t.page({ storage: seatOf(tb) });
      let times = 0;
      await page.route('**/seats', (route) => (++times <= 2 ? route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }) : route.continue()));
      t.quiet(/502/);
      await page.goto(`${t.base}/${tb.code}`);
      await page.locator(START).waitFor({ timeout: 12_000 });
    },
    'Back while a room opens stays on the page before': async (t) => {
      const tb = await table(t.base);
      const page = await t.page();
      await page.goto(t.base);
      await page.locator('.home input.code').fill(tb.code);
      await page.locator('form.joinform .btn').click();
      await page.route('**/seats', async (route) => { await wait(1200); await route.continue().catch(() => {}); });
      await page.locator('.join button[type=submit]').click();
      await page.waitForTimeout(300);
      await page.goBack();
      await page.locator('.home form.joinform').waitFor();
      await page.waitForTimeout(2200);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.ok(await page.locator('.home form.joinform').isVisible(), 'pulled into the room');
      assert.equal(tb.seats[0].view.members.filter((m) => m.connected).length, 3);
    },
    'Back from a room you opened leads to the start page': async (t) => {
      const page = await t.page();
      await page.goto('about:blank');
      await page.goto(t.base);
      await page.getByRole('button', { name: 'New room' }).click();
      await page.locator('.lobby .code').waitFor();
      await page.goBack();
      await page.waitForTimeout(400);
      assert.ok(page.url().startsWith(t.base), `Back left the app: ${page.url()}`);
      await page.locator('.home form.joinform').waitFor();
    },
    'the server starts again: the next room has the right clock': async (t) => {
      const page = await t.page();
      await page.goto(t.base);
      // The clock of a server that had been up for an hour longer, as before a deploy.
      await page.evaluate(() => {
        const real = performance.now.bind(performance);
        const later = { on: false };
        window.__sleep = () => (later.on = true);
        performance.now = () => real() + (later.on ? 3_600_000 : 0);
        const frame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (fn) => frame(() => fn(performance.now()));
      });
      await page.getByRole('button', { name: 'New room' }).click();
      await page.locator('.lobby .code').waitFor();
      await page.waitForTimeout(700);
      await page.locator('.bar a.home').click();
      await page.evaluate(() => window.__sleep());
      await page.getByRole('button', { name: 'New room' }).click();
      await page.locator('.lobby .code').waitFor();
      await settled(page);
      await page.locator(START).click();
      await page.locator(FIELD).first().waitFor();
      // The round is at its start, not an hour in (over) or an hour away.
      await page.waitForTimeout(800);
      assert.match(await page.locator('.banner').textContent(), /Get ready/);
      await page.waitForTimeout(5200);
      assert.ok(!(await page.locator('.banner').allTextContents()).join().includes('Get ready'), 'the round doesn’t start');
    },
    'the network goes without a word: a new line, and the game goes on': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const page = await t.page({ storage: seatOf(tb) });
      // From some moment on nothing comes through any more, and nobody says so (Wi-Fi to mobile, on an iPhone).
      await page.addInitScript(() => {
        window.__lines = [];
        const Real = window.WebSocket;
        window.WebSocket = class extends Real {
          constructor(...a) {
            super(...a);
            window.__lines.push(this);
            this.dead = false;
            super.addEventListener('message', (e) => { if (this.dead) e.stopImmediatePropagation(); });
          }
          send(data) { if (!this.dead) super.send(data); }
        };
      });
      await page.goto(`${t.base}/${tb.code}`);
      await page.locator(FIELD).first().waitFor();
      await page.waitForTimeout(600);
      await page.evaluate(() => (window.__lines[0].dead = true));
      await t.until(() => page.evaluate(() => window.__lines.length > 1 && window.__lines.at(-1).readyState === 1), 'a new line', 14_000);
      await page.locator(FIELD).first().waitFor();
      assert.equal(await page.locator('ewo-connection').getAttribute('state'), 'online');
    },
    'the connection drops and comes back': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const gate = await t.gate();
      t.quiet(/^console: /);
      const page = await at(t, tb, 0, { base: gate.base });
      await page.locator(FIELD).first().waitFor();
      gate.cut();
      await page.locator('ewo-connection[state=reconnecting]').waitFor({ state: 'attached', timeout: 12_000 });
      gate.restore();
      await page.locator('ewo-connection[state=online]').waitFor({ state: 'attached', timeout: 20_000 });
      await page.locator(FIELD).first().waitFor();
      assert.equal(tb.seats[1].view.host, tb.seats[0].who.id);
    },
    'coming into a round plays no sound for what’s long past': async (t) => {
      const tb = await table(t.base, { people: ['Anna', 'Ben', 'Cem', 'Dora'], start: true, settings: { mode: 'custom', rate: 4, target: 500, feel: { ...SLOW, stillTime: 0, freeTime: 0, powerupEvery: 0.5 } } });
      await wait(9000);
      const tones = await tonesOnJoining(t, tb);
      assert.ok(tones <= 4, `${tones} sounds at once`);
    },
    'the experience of the last game isn’t shown after one you only watched': async (t) => {
      const tb = await table(t.base, { people: ['Anna', 'Ben', 'Cem'], settings: { feel: QUICK, target: 1 } });
      const gate = await t.gate();
      t.quiet(/^console: /);
      const page = await at(t, tb, 1, { base: gate.base });
      // Until a game brings Ben points.
      for (let n = 0; n < 8 && !(await page.locator('.final .xp').count()); n++) {
        if (n) tb.seats[0].send(UP.STOP);
        await page.locator('.lobby').waitFor();
        tb.seats[0].send(UP.START);
        await page.locator('.final').waitFor({ timeout: 30_000 });
      }
      assert.ok(await page.locator('.final .xp').count(), 'no points in eight games');
      tb.seats[0].send(UP.STOP);
      await page.locator('.lobby').waitFor();
      tb.seats[0].send(UP.ME, { team: 0 });
      tb.seats[2].send(UP.ME, { team: 1 });
      // The next one starts while Ben has no network: Ben watches it.
      gate.cut();
      await t.until(() => tb.seats[0].view.members.find((m) => m.name === 'Ben')?.connected === false, 'Ben away', 12_000);
      tb.seats[0].send(UP.SETTINGS, { type: 'teams', teams: 2, teamTarget: 1, feel: { ...QUICK, stillTime: 5 } });
      tb.seats[0].send(UP.START);
      gate.restore();
      await page.locator('.final').waitFor({ timeout: 40_000 });
      assert.equal(await page.locator('.final .xp').count(), 0, 'the last game’s points again');
    },
    'steering: a second finger, and a finger the system takes away': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const page = await at(t, tb, 0, SIDEWAYS);
      await page.locator(FIELD).first().waitFor();
      const mine = tb.seats[0].round.start.players.findIndex((p) => p.id === tb.seats[0].who.id);
      const dirs = () => tb.seats[1].heard.filter(([type, p]) => type === DOWN.ACTION_ADD && p[2] === mine).map(([, p]) => p[5]);
      await page.waitForTimeout(500);
      const finger = (type, id, x) => page.evaluate(([type, id, x]) => {
        const el = document.elementFromPoint(x, 200);
        el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: 200, bubbles: true, cancelable: true }));
      }, [type, id, x]);
      await finger('pointerdown', 11, 300);
      await finger('pointerdown', 12, 560);
      await finger('pointerup', 12, 560);
      await finger('pointercancel', 11, 300);
      await t.until(() => dirs().length >= 4, 'four turns');
      assert.deepEqual(dirs().slice(0, 4), [-1, 1, -1, 0]);
    },
    'arrow keys on a control in Settings are the control’s, not the curve’s': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const page = await at(t, tb);
      await page.locator(FIELD).first().waitFor();
      await settings(page).click();
      const language = page.locator('ewo-sheet[open] ewo-segmented').first();
      await language.getByRole('radio', { name: 'English' }).click();
      const before = tb.seats[1].heard.filter(([type]) => type === DOWN.ACTION_ADD).length;
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(300);
      assert.equal(tb.seats[1].heard.filter(([type]) => type === DOWN.ACTION_ADD).length, before, 'the curve turned');
      assert.equal(await page.evaluate(() => localStorage.getItem('ewo:lang')), 'de', 'the language didn’t move');
    },
    'a double tap on a name doesn’t take them out': async (t) => {
      const tb = await table(t.base);
      const page = await at(t, tb, 0, PHONE);
      await page.locator('.player', { hasText: 'Ben' }).click();
      const out = page.locator('ewo-sheet[open] .danger-fill');
      await out.waitFor();
      await out.evaluate((e) => e.click());
      await page.waitForTimeout(400);
      assert.equal(tb.seats[0].closed === null ? 3 : tb.seats[1].view.members.length, 3);
      await page.waitForTimeout(400);
      await out.click();
      await t.until(() => tb.seats[1].closed === 4403, 'Ben out');
    },
    'a target out of range shows what counts': async (t) => {
      const tb = await table(t.base, { settings: { target: 500 } });
      const page = await at(t, tb);
      const target = page.locator('input[type=number]');
      await target.fill('9999');
      await target.press('Tab');
      await page.waitForTimeout(300);
      assert.equal(await target.inputValue(), '500');
      await target.fill('');
      await target.press('Tab');
      await page.waitForTimeout(300);
      assert.equal(await target.inputValue(), '500');
    },
    'the shared keyboard: a seat goes, another comes': async (t) => {
      const page = await t.page();
      await page.goto(t.base);
      await keyboard(page);
      await page.locator('.seat .remove').first().click();
      assert.equal(await page.locator('.setup .seat').count(), 1);
      await page.getByRole('button', { name: 'Add a seat' }).click();
      await page.getByRole('button', { name: 'Add a seat' }).click();
      assert.equal(await page.locator('.setup .seat').count(), 3);
      const colours = await page.locator('.seat select').evaluateAll((all) => all.map((s) => s.value));
      assert.equal(new Set(colours).size, 3, 'two seats in one colour');
      assert.ok(await page.locator('.setup .go .btn.primary').isEnabled());
    },
    'the shared keyboard: a held key is one key, Ctrl steers, and nothing rebinds in the game': async (t) => {
      const page = await t.page();
      await page.goto(t.base);
      await keyboard(page);
      const keys = page.locator('.seat .keys').first();
      await keys.click();
      await page.keyboard.down('KeyQ');
      await page.keyboard.down('KeyQ'); // the repeat
      await page.keyboard.up('KeyQ');
      await page.keyboard.press('ControlLeft');
      assert.equal((await keys.textContent()).trim(), 'Q L-Ctrl');
      await page.locator('.seat .keys').nth(1).click(); // left open
      await page.locator('.setup .go .btn.primary').click();
      await page.locator(FIELD).first().waitFor();
      const before = await page.locator('.keys').last().textContent();
      await page.keyboard.press('KeyZ');
      await page.keyboard.press('KeyX');
      assert.equal(await page.locator('.keys').last().textContent(), before);
      // Ctrl's own press isn't taken for a shortcut: the event is used up.
      const used = await page.evaluate(() => {
        const e = new KeyboardEvent('keydown', { code: 'ControlLeft', key: 'Control', ctrlKey: true, bubbles: true, cancelable: true });
        document.body.dispatchEvent(e);
        return e.defaultPrevented;
      });
      assert.ok(used, 'Ctrl doesn’t steer');
    },
    'the shared keyboard stands still while its window is hidden': async (t) => {
      const page = await t.page();
      await page.goto(t.base);
      await keyboard(page);
      await page.locator('.setup .go .btn.primary').click();
      await page.locator(FIELD).first().waitFor();
      const show = (state) => page.evaluate((s) => { Object.defineProperty(document, 'visibilityState', { value: s, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, state);
      await page.waitForTimeout(400);
      await show('hidden');
      await page.locator('.banner').getByText('Paused').waitFor();
      await page.waitForTimeout(6000); // the round would be well under way by now
      await show('visible');
      await page.locator('.banner').getByText('Round 1').waitFor({ timeout: 3000 });
    },
    'an upright tablet shows the board and the field, a phone asks to be turned': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const page = await at(t, tb, 0, { ...PHONE, viewport: { width: 820, height: 1106 } });
      await page.locator(FIELD).first().waitFor();
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.portrait').isVisible(), false);
      const [board, field] = [await page.locator('aside.board').boundingBox(), await page.locator('.arena .field').boundingBox()];
      assert.ok(board.y + board.height <= field.y && field.y + field.height <= 1106 && field.width > 500, JSON.stringify([board, field]));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('.portrait').waitFor();
    },
    'ten players are all on the board beside a phone’s field': async (t) => {
      const people = ['Anna', 'Ben', 'Cem', 'Dora', 'Emil', 'Fay', 'Gus', 'Hanna', 'Ivo', 'Jule'];
      const tb = await table(t.base, { people, start: true, settings: { feel: SLOW, type: 'teams', teams: 4, teamTarget: 50 } });
      const page = await at(t, tb, 9, { ...SIDEWAYS, viewport: { width: 667, height: 331 } });
      await page.locator(FIELD).first().waitFor();
      await page.waitForTimeout(400);
      const last = await page.locator('.board .row').nth(13).boundingBox();
      const rows = await page.locator('.board .rows').boundingBox();
      assert.ok(last.y + last.height <= rows.y + rows.height + 1 && last.y + last.height <= 331, JSON.stringify([last, rows]));
    },
    'the shared keyboard: Back leads to the start page': async (t) => {
      const page = await t.page();
      await page.goto('about:blank');
      await page.goto(t.base);
      await keyboard(page);
      await page.goBack();
      await page.waitForTimeout(400);
      assert.ok(page.url().startsWith(t.base), `Back left the app: ${page.url()}`);
      await page.locator('.home form.joinform').waitFor();
    },
    'a small phone held sideways shows the whole field and the way to Settings': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const page = await at(t, tb, 0, { ...SIDEWAYS, viewport: { width: 568, height: 320 } });
      await page.locator(FIELD).first().waitFor();
      for (const q of ['.arena .stage', '.arena .side']) {
        const b = await page.locator(q).boundingBox();
        assert.ok(b.x >= 0 && b.x + b.width <= 568, `${q}: ${Math.round(b.x)} to ${Math.round(b.x + b.width)}`);
      }
    },
    'your own name shows in the lobby at 320 px, with every tag': async (t) => {
      const tb = await table(t.base, { settings: { type: 'teams' } });
      const page = await at(t, tb, 0, { ...PHONE, viewport: { width: 320, height: 568 } });
      assert.ok(await page.locator('.player.me .name').evaluate((e) => e.scrollWidth <= e.clientWidth), 'cut');
      assert.equal(await page.evaluate(() => innerWidth), 320, 'the page is wider than the phone');
    },
    'typing in the feedback field isn’t steering': async (t) => {
      const tb = await table(t.base, { start: true, settings: { feel: SLOW, target: 500 } });
      const page = await at(t, tb);
      await page.locator(FIELD).first().waitFor();
      const typed = await page.evaluate(() => {
        const host = document.createElement('div');
        document.body.append(host);
        const field = document.createElement('textarea');
        host.attachShadow({ mode: 'open' }).append(field);
        const e = new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true, cancelable: true, composed: true });
        field.dispatchEvent(e);
        return !e.defaultPrevented;
      });
      assert.ok(typed, 'the “a” is swallowed');
    },
    'a room with the storage blocked': async (t) => {
      const page = await t.page({ prefs: false });
      await page.addInitScript(() => {
        for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: () => { throw new DOMException('e2e', 'SecurityError'); } });
      });
      await page.goto(t.base);
      await page.locator('.home .field input').first().fill('Anna');
      await page.locator('.home .btn.primary').click();
      await page.locator('.lobby .code').waitFor();
    },
    'taken out of the room: the start page says so': async (t) => {
      const tb = await table(t.base);
      const page = await at(t, tb, 1);
      await page.locator('.lobby .code').waitFor();
      tb.seats[0].send(UP.KICK, { id: tb.seats[1].who.id });
      await page.getByText('The host took you out of the room.').waitFor();
    },
  },
};

/** The sounds a page starts in its first second in a round that has been going for a while. */
async function tonesOnJoining(t, tb) {
  const page = await t.page({ storage: seatOf(tb, 3) });
  await page.addInitScript(() => {
    window.__tones = 0;
    const real = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...a) { window.__tones++; return real.apply(this, a); };
  });
  await page.goto(t.base);
  await page.mouse.click(5, 5);
  await page.evaluate((code) => { history.pushState(null, '', `/${code}`); dispatchEvent(new PopStateEvent('popstate')); }, tb.code);
  await page.locator('.join button[type=submit]').waitFor();
  await settled(page);
  await page.locator('.join button[type=submit]').click();
  await page.locator('.arena .field canvas').first().waitFor();
  await page.waitForTimeout(400);
  return page.evaluate(() => window.__tones);
}
