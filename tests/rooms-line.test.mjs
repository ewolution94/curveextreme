// Lines that drop, hosts who leave, games left alone, and settings no page would send: what the rooms do with
// them, on a socket that isn't one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRooms } from '../server/rooms.mjs';
import { encode, decode } from '../shared/wire.mjs';
import { UP, DOWN } from '../shared/protocol.mjs';

const PROFILES = { list: () => [], get: () => null, save: () => null };
const S = 1000;

function socket() {
  const on = {}, got = [];
  const ws = { on: (e, fn) => (on[e] = fn), sendBinary: (b) => got.push(decode(b)), close: (code) => ((ws.code = code), on.close?.()), got, code: null, send: (type, payload) => on.message(encode([type, payload]), true), drop: () => on.close?.() };
  return ws;
}
const who = (name) => ({ id: `id-${name}-0000`, secret: `secret-${name}-0000`, name, colour: null, avatar: null });
/** A room with these people in it; `view()` is what the last of them was told last. */
function room(...names) {
  const rooms = createRooms({ profiles: PROFILES });
  let code = null;
  const people = {};
  const enter = (name) => {
    const r = rooms.reserve(code, who(name));
    assert.equal(r.status, 200, `${name}: ${r.body.code}`);
    code = r.body.code;
    rooms.connect((people[name] = socket()), r.body.session);
  };
  names.forEach(enter);
  const view = (name) => people[name].got.findLast(([, p]) => p?.view)[1].view;
  return { rooms, people, enter, view, code };
}

test('a new team gets its share of the people', () => {
  const { people, view } = room('anna', 'ben', 'cem', 'dora', 'emil', 'fay');
  const teams = () => view('anna').members.map((m) => m.team);
  people.anna.send(UP.SETTINGS, { type: 'teams' });
  assert.deepEqual(teams(), [0, 1, 0, 1, 0, 1]);
  people.anna.send(UP.SETTINGS, { teams: 3 });
  assert.deepEqual([0, 1, 2].map((n) => teams().filter((x) => x === n).length), [2, 2, 2]);
  assert.deepEqual(teams().slice(0, 4), [0, 1, 0, 1], 'who was there first stays');
  people.anna.send(UP.SETTINGS, { teams: 2 });
  assert.deepEqual([0, 1].map((n) => teams().filter((x) => x === n).length), [3, 3]);
});

test('a line that drops keeps the seat, the team and the host’s role for a while', () => {
  const { rooms, people, enter, view } = room('anna', 'ben');
  people.anna.send(UP.SETTINGS, { type: 'teams' });
  people.anna.send(UP.ME, { team: 1 });
  people.anna.drop();
  assert.equal(view('ben').host, 'id-anna-0000');
  assert.equal(view('ben').members[0].connected, false);
  enter('anna');
  assert.deepEqual([view('ben').host, view('ben').members[0].team, view('ben').members[0].connected], ['id-anna-0000', 1, true]);
  // Not for ever: ten seconds for the role, a minute for the seat.
  people.anna.drop();
  rooms.sweep(Date.now() + 11 * S);
  assert.equal(view('ben').host, 'id-ben-0000');
  people.ben.send(UP.PING, [1]);
  rooms.sweep(Date.now() + 61 * S);
  assert.deepEqual(view('ben').members.map((m) => m.name), ['ben']);
  rooms.close();
});

test('someone who joins while the host reloads isn’t the host', () => {
  const { people, enter, view } = room('anna');
  people.anna.drop();
  enter('ben');
  assert.equal(view('ben').host, 'id-anna-0000');
});

test('a host who leaves makes room at once', () => {
  const { people, view } = room('anna', 'ben');
  people.anna.send(UP.LEAVE, {});
  assert.equal(view('ben').host, 'id-ben-0000');
  assert.equal(view('ben').members.length, 1);
});

test('a game goes on while everyone’s line is down, and ends when nobody comes back', () => {
  const { rooms, people, enter, view } = room('anna');
  people.anna.send(UP.START, {});
  people.anna.drop();
  rooms.sweep(Date.now() + 5 * S);
  enter('anna');
  assert.equal(view('anna').phase, 'playing');
  people.anna.drop();
  rooms.sweep(Date.now() + 25 * S);
  enter('anna');
  assert.equal(view('anna').phase, 'lobby');
  rooms.close();
});

test('a page that says nothing for a minute and a half is gone', () => {
  const { rooms, people } = room('anna', 'ben');
  rooms.sweep(Date.now() + 60 * S);
  assert.equal(people.anna.code, null);
  rooms.sweep(Date.now() + 91 * S);
  assert.equal(people.anna.code, 4408);
  rooms.close();
});

test('settings no page would send can’t stop the server', () => {
  const { rooms, people, view } = room('anna', 'ben');
  people.anna.send(UP.SETTINGS, { mode: 'custom', powerups: Array(5000).fill('fat'), feel: { fieldWide: 1e9, fieldTall: 1e9, spawnApart: 1e12, spawnMargin: -5, powerupMax: 1e12 } });
  const { powerups, feel } = view('ben').settings;
  assert.deepEqual(powerups, ['fat']);
  assert.ok(feel.fieldWide <= 4 && feel.fieldTall <= 4 && feel.spawnApart <= 240 && feel.spawnMargin > 0 && feel.powerupMax <= 100);
  rooms.close();
});
