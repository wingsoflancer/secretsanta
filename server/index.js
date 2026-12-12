import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getDoc, putDoc } from './storage.js'; // loads saved data first (Postgres or local files)
import { getProducts, getProduct, isLivePriced, withLivePrices } from './products.js';
import { getRates } from './rates.js';
import {
  initAuth, hashSecret, verifySecret, getSession, loginMember, loginOrganizer, logout,
  revokeMember, revokeGroup, lockedFor, recordFailure, clearFailures, requireMember, requireOrganizer,
  hasAccess, joinGroup, newJoinCode, normalizeCode, requireAccess,
} from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, '..', 'dist');
const PORT = process.env.PORT || 4646;

// ---------- data (kept in memory, saved via storage.js) ----------
const db = getDoc('data') || { groups: [] };
db.groups ||= [];
// Migrate wishlist items saved before product IDs were prefixed by source
for (const g of db.groups) for (const m of g.members) for (const w of m.wishlist) {
  if (w.productId && /^\d+$/.test(w.productId)) w.productId = `dj-${w.productId}`;
}

const save = () => putDoc('data', db, { pretty: true });
initAuth(db, save);

// Every group needs a join code; give one to groups created before codes existed
const codeTaken = (code) => db.groups.some((g) => g.joinCode === code);
let addedCodes = false;
for (const g of db.groups) {
  if (!g.joinCode) {
    g.joinCode = newJoinCode(codeTaken);
    addedCodes = true;
  }
}
if (addedCodes) save();
// Groups without an organiser yet can only be reached by someone who knows their code,
// so show those codes to whoever runs the server
for (const g of db.groups.filter((x) => !x.organizerHash)) {
  console.log(`🔑 "${g.name}" has no organiser yet. Its join code is ${g.joinCode}`);
}
const newId = () => crypto.randomUUID().slice(0, 8);
const clean = (s) => String(s ?? '').trim();

// ---------- helpers ----------
const sameFamily = (a, b) =>
  a.family && b.family && a.family.toLowerCase() === b.family.toLowerCase();

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// ---------- the draw ----------
// `group.assignments` maps giverId -> receiverId. It can be partial: people
// roll their own recipient one at a time, or the organiser draws the rest.

const validPair = (excludeFamily) => (g, r) => g.id !== r.id && !(excludeFamily && sameFamily(g, r));

const IMPOSSIBLE =
  'With these families it is impossible for everyone to get someone outside their own family. ' +
  'Add more people or turn off "Do not include family".';

/** Who still needs a recipient, and who hasn't been picked yet. */
function openSlots(group) {
  const a = group.assignments || {};
  const taken = new Set(Object.values(a));
  return {
    givers: group.members.filter((m) => !a[m.id]),
    receivers: group.members.filter((m) => !taken.has(m.id)),
  };
}

/** Can every giver get a different valid receiver? (Kuhn's bipartite matching) */
function canMatch(givers, receivers, valid) {
  if (givers.length !== receivers.length) return false;
  const owner = new Map(); // receiverId -> giver
  const place = (g, seen) => {
    for (const r of receivers) {
      if (seen.has(r.id) || !valid(g, r)) continue;
      seen.add(r.id);
      const current = owner.get(r.id);
      if (!current || place(current, seen)) {
        owner.set(r.id, g);
        return true;
      }
    }
    return false;
  };
  return givers.every((g) => place(g, new Set()));
}

const isComplete = (g) =>
  g.members.length >= 2 && Object.keys(g.assignments || {}).length === g.members.length;

/**
 * Fill in recipients for everyone who doesn't have one yet, keeping existing rolls.
 * Nobody gets themselves; with excludeFamily, nobody gets their own family.
 */
function drawRemaining(group) {
  if (group.members.length < 2) throw new Error('You need at least 2 people to draw names.');
  const valid = validPair(group.excludeFamily);
  const { givers, receivers } = openSlots(group);
  if (!canMatch(givers, receivers, valid)) throw new Error(IMPOSSIBLE);

  // Rejection sampling gives a perfectly fair random result...
  for (let attempt = 0; attempt < 5000; attempt++) {
    const picks = shuffle(receivers);
    if (givers.every((g, i) => valid(g, picks[i]))) {
      givers.forEach((g, i) => (group.assignments[g.id] = picks[i].id));
      return;
    }
  }
  // ...with randomised backtracking for tight constraints (a solution exists).
  const used = new Set();
  const solve = (i) => {
    if (i === givers.length) return true;
    for (const r of shuffle(receivers)) {
      if (used.has(r.id) || !valid(givers[i], r)) continue;
      used.add(r.id);
      group.assignments[givers[i].id] = r.id;
      if (solve(i + 1)) return true;
      used.delete(r.id);
      delete group.assignments[givers[i].id];
    }
    return false;
  };
  solve(0);
}

/**
 * One person rolls their own recipient. Only picks a name that still lets
 * everyone else who hasn't rolled get a valid match, so nobody gets stuck.
 * `skipOwnFamily`: the person asked not to get anyone from their own family
 * (always the case when the organiser has turned the rule on for everyone).
 */
function rollFor(group, member, skipOwnFamily = false) {
  if (group.members.length < 2) throw new Error('You need at least 2 people in the group to roll.');
  const groupRule = validPair(group.excludeFamily); // what everyone still to roll must be able to get
  const mine = validPair(group.excludeFamily || skipOwnFamily); // what this person may get
  const { givers, receivers } = openSlots(group);
  const others = givers.filter((g) => g.id !== member.id);
  for (const pick of shuffle(receivers.filter((r) => mine(member, r)))) {
    if (canMatch(others, receivers.filter((r) => r.id !== pick.id), groupRule)) {
      group.assignments[member.id] = pick.id;
      return pick;
    }
  }
  if (skipOwnFamily && !group.excludeFamily) {
    throw new Error(
      "Nobody outside your family can be given to you right now without leaving someone stuck. Untick \"Don't give me anyone from my family\" to roll."
    );
  }
  throw new Error(IMPOSSIBLE);
}

/**
 * Remember which rules applied when a match was made, so the organiser's draw check can tell
 * "rolled before the family rule was turned on" apart from a real problem.
 */
function recordRules(group, giverIds, { by, ownChoice = false }) {
  group.assignmentMeta ||= {};
  for (const id of giverIds) {
    group.assignmentMeta[id] = { at: Date.now(), by, groupRule: !!group.excludeFamily, ownChoice: !!ownChoice };
  }
}

function clearAssignments(group) {
  group.assignments = null;
  group.assignmentMeta = {};
}

// ---------- organiser's draw check (never shows real names) ----------
const CODE_NAMES = [
  '❄️ Snowflake', '🍪 Gingerbread', '🌿 Mistletoe', '✨ Tinsel', '🦌 Reindeer', '🍃 Holly', '🍭 Candy Cane',
  '🔔 Sleigh Bell', '⛄ Snowman', '🥜 Nutcracker', '🌲 Pinecone', '🧊 Icicle', '🥛 Eggnog', '☕ Cocoa',
  '🌬️ Frosty', '🎶 Jingle', '⭐ Twinkle', '🌟 Starlight', '🌲 Evergreen', '🌰 Chestnut', '🍒 Cranberry',
  '🍬 Peppermint', '🍑 Sugarplum', '💐 Wreath', '🧦 Stocking', '🏮 Lantern', '🎄 Ornament', '🌺 Poinsettia',
  '🪵 Yule Log', '🔮 Snow Globe', '🧤 Mitten', '🧣 Scarf', '🏠 Igloo', '🐧 Penguin', '🐻‍❄️ Polar Bear',
  '🐦 Robin', '🍮 Plum Pudding', '☁️ Marshmallow', '🍯 Toffee', '🍫 Fudge', '🍂 Cinnamon', '🌰 Nutmeg',
  '☄️ Comet', '💘 Cupid', '💨 Dasher', '💃 Dancer', '🦄 Prancer', '🦊 Vixen', '⚡ Blitzen', '🌌 Aurora',
  '💫 Sparkle', '🎀 Ribbon', '🔴 Bauble', '🎵 Carol', '👼 Angel', '🧝 Elf', '🍬 Gumdrop', '🌨️ Flurry',
  '🌪️ Blizzard', '🕯️ Candle', '🦉 Snowy Owl', '🎁 Parcel', '🛷 Sledge', '🥧 Mince Pie',
];

/** Fresh random code names for this check only (nobody can tell who is who). */
function codeNamesFor(members) {
  const words = shuffle(CODE_NAMES);
  return new Map(
    shuffle(members).map((m, i) => [m.id, words[i % words.length] + (i >= words.length ? ` ${Math.floor(i / words.length) + 1}` : '')])
  );
}

/**
 * Check a group's matches without revealing anyone. Returns check results, a table of
 * code names, and (server-side only) the ids of givers whose match has a real problem.
 */
function checkDraw(group) {
  const a = group.assignments || {};
  const meta = group.assignmentMeta || {};
  const byId = new Map(group.members.map((m) => [m.id, m]));
  const code = codeNamesFor(group.members);
  const entries = Object.entries(a);

  // How many Santas each person has
  const santasFor = new Map();
  for (const [, r] of entries) santasFor.set(r, (santasFor.get(r) || 0) + 1);

  // Every problem a match has (one match can have several, e.g. a duplicate AND inside a family)
  const problems = new Map(); // giverId -> [reasons], most serious first
  for (const [giver, receiver] of entries) {
    const gm = byId.get(giver);
    const rm = byId.get(receiver);
    const m = meta[giver];
    const reasons = [];
    if (!gm || !rm) reasons.push('unknown');
    else {
      if (giver === receiver) reasons.push('self');
      if (santasFor.get(receiver) > 1) reasons.push('duplicate');
      if (giver !== receiver && sameFamily(gm, rm)) {
        if (m?.groupRule) reasons.push('family');
        else if (m?.ownChoice) reasons.push('choice');
      }
    }
    if (reasons.length) problems.set(giver, reasons);
  }

  const rolled = entries.length;
  const total = group.members.length;
  const count = (reason) => [...problems.values()].filter((rs) => rs.includes(reason)).length;
  const sharedRecipients = [...santasFor.values()].filter((n) => n > 1).length;
  const withoutRecord = entries.filter(([giver]) => !meta[giver]).length;
  const beforeRule = group.excludeFamily
    ? entries.filter(([giver]) => meta[giver] && !meta[giver].groupRule && !meta[giver].ownChoice).length
    : 0;
  const choices = entries.filter(([giver]) => meta[giver]?.ownChoice);
  const notGiven = group.members.filter((mem) => !santasFor.has(mem.id)).length;

  const checks = [
    {
      key: 'rolled',
      ok: rolled === total && total >= 2,
      label: 'Everyone has rolled',
      detail: `${rolled} of ${total}` + (rolled < total ? (remainingCanFinish(group) ? ', and the rest can still all get a match' : ', but the rest can NOT all get a valid match') : ''),
    },
    { key: 'self', ok: count('self') === 0, label: 'Nobody has themselves', detail: count('self') ? `${count('self')} problem(s)` : 'OK' },
    {
      key: 'once',
      ok: count('duplicate') === 0 && (rolled < total || notGiven === 0),
      label: "Everyone is someone's Secret Santa exactly once",
      detail: count('duplicate')
        ? `${sharedRecipients} ${sharedRecipients === 1 ? 'person has' : 'people have'} more than one Santa (${count('duplicate')} Santas involved)`
        : rolled < total
          ? `So far no one has two Santas (${notGiven} still waiting for one)`
          : 'Each code name appears once on each side',
    },
    group.excludeFamily
      ? {
          key: 'family',
          ok: count('family') === 0,
          label: '"Do not include family" followed',
          detail:
            (count('family') ? `${count('family')} match(es) inside a family` : 'No problems') +
            (beforeRule ? ` · ${beforeRule} rolled before the rule was turned on (allowed, not checked)` : '') +
            (withoutRecord ? ` · ${withoutRecord} rolled before this check existed (can't be checked)` : ''),
        }
      : { key: 'family', ok: null, label: '"Do not include family"', detail: 'Off for this group, so nothing to check' },
    {
      key: 'choice',
      ok: choices.length ? count('choice') === 0 : null,
      label: 'Personal "not my family" choices respected',
      detail: choices.length ? `${choices.length - count('choice')} of ${choices.length}` : 'Nobody used it',
    },
  ];

  // Table rows, sorted by code name so the order says nothing about who is who
  const rows = group.members
    .map((mem) => {
      const r = a[mem.id];
      return {
        santa: code.get(mem.id),
        giftFor: r ? code.get(r) || '❓ unknown' : null,
        status: !r ? 'waiting' : problems.get(mem.id)?.[0] || 'ok',
        problems: r ? problems.get(mem.id) || [] : [],
      };
    })
    .sort((x, y) => x.santa.replace(/^\S+\s/, '').localeCompare(y.santa.replace(/^\S+\s/, '')));

  return {
    report: {
      groupName: group.name,
      checkedAt: new Date().toISOString(),
      familyRuleOn: !!group.excludeFamily,
      total,
      rolled,
      problemCount: problems.size,
      withoutRecord, // matches made before rules were recorded (family rule can't be checked for them)
      checks,
      rows,
    },
    problemGivers: [...problems.keys()],
  };
}

/**
 * Safety net: every name can be rolled only once, and nobody has themselves.
 * The draw logic already guarantees this; this check makes sure nothing is ever saved otherwise.
 */
function assignmentsAreValid(group) {
  const a = group.assignments || {};
  const ids = new Set(group.members.map((m) => m.id));
  const receivers = Object.values(a);
  return (
    new Set(receivers).size === receivers.length &&
    Object.entries(a).every(([giver, receiver]) => giver !== receiver && ids.has(giver) && ids.has(receiver))
  );
}

/** Run a change to the assignments; undo it if the result isn't valid. */
function changeAssignments(group, change) {
  const before = { ...(group.assignments || {}) };
  const result = change();
  if (!assignmentsAreValid(group)) {
    group.assignments = before;
    throw new Error('Something went wrong with the draw, so nothing was saved. Please try again.');
  }
  return result;
}

/**
 * Could everyone who hasn't rolled yet still get a valid match under the group's rules?
 * Before anyone has rolled this is always "yes": the organiser may still be setting things
 * up, and the draw itself explains any problem when it happens.
 */
const remainingCanFinish = (group) => {
  if (!Object.keys(group.assignments || {}).length) return true;
  const { givers, receivers } = openSlots(group);
  return canMatch(givers, receivers, validPair(group.excludeFamily));
};

// What everyone may see about a group (who has rolled, but never who they got!)
const publicGroup = (g) => {
  const a = g.assignments || {};
  return {
    id: g.id,
    name: g.name,
    drawn: isComplete(g),
    started: Object.keys(a).length > 0,
    rolledCount: Object.keys(a).length,
    excludeFamily: !!g.excludeFamily,
    members: g.members.map((m) => ({
      id: m.id,
      name: m.name,
      family: m.family || null,
      wishlistCount: m.wishlist.length,
      rolled: !!a[m.id],
      claimed: !!m.pinHash, // has set a PIN (the PIN itself never leaves the server)
    })),
    hasOrganizer: !!g.organizerHash,
    hasGroupPin: !!g.groupPinHash,
    currency: g.currency || null, // chosen by the organiser; null = each viewer's own choice
  };
};

const validCurrency = (c) => typeof c === 'string' && /^[A-Z]{3}$/.test(c);

// The group as this browser may see it: organisers also get the join code to share
const groupFor = (req, g, organizer = getSession(req)?.organizerOf.includes(g.id)) => ({
  ...publicGroup(g),
  ...(organizer ? { joinCode: g.joinCode } : {}),
});

const PIN_RULE = 'Your PIN needs at least 4 characters.';
const GROUP_PIN_RULE = 'The group PIN needs at least 4 characters.';
const ORGANIZER_RULE = 'The organiser password needs at least 6 characters.';
const validPin = (s) => typeof s === 'string' && s.trim().length >= 4 && s.length <= 64;
const validOrganizerPassword = (s) => typeof s === 'string' && s.trim().length >= 6 && s.length <= 128;
const lockMessage = (mins) => `Too many wrong tries. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`;

const makeMember = (name) => ({ id: newId(), name, family: null, wishlist: [] });

// ---------- app ----------
const app = express();
// Behind Render's (or another host's) proxy: trust it for the visitor's real IP address
// (used by the wrong-PIN/code limits) and for HTTPS (so the login cookie gets "Secure").
if (process.env.RENDER || process.env.TRUST_PROXY) app.set('trust proxy', 1);
app.use(express.json());

app.param('gid', (req, res, next, gid) => {
  req.group = db.groups.find((g) => g.id === gid);
  if (!req.group) return res.status(404).json({ error: 'Group not found' });
  next();
});
app.param('mid', (req, res, next, mid) => {
  req.member = req.group.members.find((m) => m.id === mid);
  if (!req.member) return res.status(404).json({ error: 'Person not found' });
  next();
});

// Groups this browser has joined (nobody can list other people's groups)
app.get('/api/groups', (req, res) => {
  res.json(
    db.groups.filter((g) => hasAccess(req, g.id)).map((g) => ({
      id: g.id,
      name: g.name,
      memberCount: g.members.length,
      drawn: isComplete(g),
    }))
  );
});

app.post('/api/groups', async (req, res) => {
  const name = clean(req.body.name);
  if (!name) return res.status(400).json({ error: 'Give your group a name' });
  if (!validOrganizerPassword(req.body.organizerPassword)) return res.status(400).json({ error: ORGANIZER_RULE });
  if (!validPin(req.body.groupPin)) return res.status(400).json({ error: GROUP_PIN_RULE });
  const names = [...new Set((req.body.members || []).map(clean).filter(Boolean))];
  const group = {
    id: newId(),
    name,
    members: names.map(makeMember),
    assignments: null,
    excludeFamily: false,
    organizerHash: await hashSecret(req.body.organizerPassword),
    groupPinHash: await hashSecret(req.body.groupPin),
    joinCode: newJoinCode(codeTaken),
    currency: validCurrency(req.body.currency) ? req.body.currency : null,
  };
  db.groups.push(group);
  joinGroup(req, res, group.id);
  loginOrganizer(req, res, group.id); // the creator is the organiser (also saves)
  res.status(201).json(groupFor(req, group, true));
});

// Join a group: the code (usually inside the invite link) plus the group PIN
const JOIN_TRIES = 10; // wrong codes/PINs per device or network
const GROUP_PIN_TRIES = 30; // wrong group PINs per group, from anywhere
const JOIN_LOCK_MS = 15 * 60 * 1000;
app.post('/api/join', async (req, res) => {
  const ipKey = `j:${req.ip}`; // limit guessing per device/network
  const mins = lockedFor(ipKey);
  if (mins) return res.status(429).json({ error: lockMessage(mins) });
  const code = normalizeCode(req.body.code);
  const group = code && db.groups.find((g) => normalizeCode(g.joinCode) === code);
  if (!group) {
    const left = recordFailure(ipKey, JOIN_TRIES, JOIN_LOCK_MS);
    return res.status(404).json({
      error: left ? "That link or code doesn't match any group. Check it with your organiser." : lockMessage(15),
    });
  }

  if (group.groupPinHash) {
    const pin = req.body.pin;
    // Asked without a PIN: tell the invite page which group it is, so it can ask for the PIN
    if (pin == null || pin === '') {
      return res.status(401).json({ error: 'Enter the group PIN.', needPin: true, groupName: group.name });
    }
    const groupKey = `gp:${group.id}`;
    const groupMins = lockedFor(groupKey);
    if (groupMins) return res.status(429).json({ error: lockMessage(groupMins) });
    if (!(await verifySecret(String(pin), group.groupPinHash))) {
      const left = Math.min(
        recordFailure(ipKey, JOIN_TRIES, JOIN_LOCK_MS),
        recordFailure(groupKey, GROUP_PIN_TRIES, JOIN_LOCK_MS)
      );
      return res.status(401).json({
        error: left ? 'Wrong group PIN. Check it with your organiser.' : lockMessage(15),
        needPin: true,
        groupName: group.name,
      });
    }
  }
  // Note: a correct code/PIN does NOT clear earlier misses, otherwise someone could slip in
  // their own group's details between guesses to reset the counter. Misses expire after 15 minutes.
  joinGroup(req, res, group.id);
  res.json({ id: group.id, name: group.name });
});

// Organiser: set the group's currency (prices, totals and the gift budget use it for everyone)
app.put('/api/groups/:gid/currency', requireOrganizer, (req, res) => {
  const c = req.body.currency;
  if (c !== null && !validCurrency(c)) return res.status(400).json({ error: 'Pick a currency from the list.' });
  req.group.currency = c;
  save();
  res.json(groupFor(req, req.group));
});

// Organiser: set or change the group PIN (people already in stay in)
app.post('/api/groups/:gid/group-pin', requireOrganizer, async (req, res) => {
  if (!validPin(req.body.pin)) return res.status(400).json({ error: GROUP_PIN_RULE });
  req.group.groupPinHash = await hashSecret(req.body.pin);
  clearFailures(`gp:${req.group.id}`);
  save();
  res.json(groupFor(req, req.group));
});

app.get('/api/groups/:gid', requireAccess, (req, res) => res.json(groupFor(req, req.group)));

// Organiser: make a new join code (the old one stops working; people already in stay in)
app.post('/api/groups/:gid/join-code', requireOrganizer, (req, res) => {
  req.group.joinCode = newJoinCode(codeTaken);
  save();
  res.json(groupFor(req, req.group));
});

app.delete('/api/groups/:gid', requireOrganizer, (req, res) => {
  db.groups = db.groups.filter((g) => g !== req.group);
  revokeGroup(req.group.id);
  save();
  res.json({ ok: true });
});

// ---------- logins ----------
// Who is this browser logged in as?
app.get('/api/session', (req, res) => {
  const s = getSession(req);
  const exists = (gid) => db.groups.some((g) => g.id === gid);
  res.json({
    joined: (s?.joined || []).filter(exists),
    members: Object.fromEntries(Object.entries(s?.members || {}).filter(([gid]) => exists(gid))),
    organizerOf: (s?.organizerOf || []).filter(exists),
  });
});

// Log in as a person. The first time, the PIN they enter becomes their PIN.
app.post('/api/groups/:gid/members/:mid/login', requireAccess, async (req, res) => {
  const key = `m:${req.group.id}:${req.member.id}`;
  const mins = lockedFor(key);
  if (mins) return res.status(429).json({ error: lockMessage(mins) });
  const pin = req.body.pin;

  if (!req.member.pinHash) {
    if (!validPin(pin)) return res.status(400).json({ error: PIN_RULE });
    const hash = await hashSecret(pin);
    if (!req.member.pinHash) {
      // still unclaimed after hashing (nobody beat us to it)
      req.member.pinHash = hash;
      loginMember(req, res, req.group.id, req.member.id);
      return res.json({ ok: true, created: true });
    }
  }
  if (typeof pin === 'string' && (await verifySecret(pin, req.member.pinHash))) {
    clearFailures(key);
    loginMember(req, res, req.group.id, req.member.id);
    return res.json({ ok: true });
  }
  const left = recordFailure(key);
  res.status(401).json({
    error: left ? `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.` : lockMessage(5),
  });
});

// Log in as organiser. Groups made before passwords existed set theirs on first login.
app.post('/api/groups/:gid/organizer/login', requireAccess, async (req, res) => {
  const key = `o:${req.group.id}`;
  const mins = lockedFor(key);
  if (mins) return res.status(429).json({ error: lockMessage(mins) });
  const password = req.body.password;

  if (!req.group.organizerHash) {
    if (!validOrganizerPassword(password)) return res.status(400).json({ error: ORGANIZER_RULE });
    req.group.organizerHash = await hashSecret(password);
    loginOrganizer(req, res, req.group.id);
    return res.json({ ok: true, created: true });
  }
  if (typeof password === 'string' && (await verifySecret(password, req.group.organizerHash))) {
    clearFailures(key);
    loginOrganizer(req, res, req.group.id);
    return res.json({ ok: true });
  }
  const left = recordFailure(key);
  res.status(401).json({ error: left ? `Wrong password. ${left} ${left === 1 ? 'try' : 'tries'} left.` : lockMessage(5) });
});

// role: 'member' (sign the person out, stay in the group), 'organizer', or 'leave' (forget the group)
app.post('/api/logout', (req, res) => {
  const role = ['member', 'organizer', 'leave'].includes(req.body.role) ? req.body.role : 'leave';
  logout(req, res, req.body.groupId, role);
  res.json({ ok: true });
});

// Organiser: clear someone's PIN (e.g. they forgot it) so they can set a new one
app.post('/api/groups/:gid/members/:mid/reset-pin', requireOrganizer, (req, res) => {
  delete req.member.pinHash;
  revokeMember(req.group.id, req.member.id);
  clearFailures(`m:${req.group.id}:${req.member.id}`);
  save();
  res.json(groupFor(req, req.group));
});

// Members
app.post('/api/groups/:gid/members', requireOrganizer, (req, res) => {
  const name = clean(req.body.name);
  if (!name) return res.status(400).json({ error: 'Enter a name' });
  if (req.group.members.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
    return res.status(400).json({ error: `${name} is already in the group` });
  }
  req.group.members.push(makeMember(name));
  clearAssignments(req.group); // group changed -> old draw no longer valid
  save();
  res.status(201).json(groupFor(req, req.group));
});

app.delete('/api/groups/:gid/members/:mid', requireOrganizer, (req, res) => {
  req.group.members = req.group.members.filter((m) => m !== req.member);
  clearAssignments(req.group);
  revokeMember(req.group.id, req.member.id);
  save();
  res.json(groupFor(req, req.group));
});

app.get('/api/groups/:gid/members/:mid', requireMember, (req, res) => {
  const { id, name, family, wishlist } = req.member;
  // Include who they're buying for (if they've rolled), so their page shows it straight away
  const rid = (req.group.assignments || {})[id];
  const r = rid && req.group.members.find((m) => m.id === rid);
  res.json({
    id, name, family,
    wishlist: withLivePrices(wishlist),
    recipient: r ? { id: r.id, name: r.name, wishlist: withLivePrices(r.wishlist) } : null,
  });
});

// Families can change at any time, as long as everyone who hasn't rolled yet could still
// get a valid match (people who already rolled keep their match).
const FAMILY_CHANGE_IMPOSSIBLE =
  "That change would leave people who haven't rolled yet with nobody outside their family to get. " +
  'Turn off "Do not include family" or reset the draw first.';

function changeFamilies(group, apply) {
  const before = group.members.map((m) => m.family);
  apply();
  if (group.excludeFamily && !remainingCanFinish(group)) {
    group.members.forEach((m, i) => (m.family = before[i])); // undo
    return false;
  }
  return true;
}

// Families: set a family name on a set of members
app.post('/api/groups/:gid/families', requireOrganizer, (req, res) => {
  const family = clean(req.body.name);
  if (!family) return res.status(400).json({ error: 'Enter a family name' });
  const ids = new Set(req.body.memberIds || []);
  const ok = changeFamilies(req.group, () => {
    for (const m of req.group.members) {
      if (ids.has(m.id)) m.family = family;
      else if (m.family && m.family.toLowerCase() === family.toLowerCase()) m.family = null;
    }
  });
  if (!ok) return res.status(400).json({ error: FAMILY_CHANGE_IMPOSSIBLE });
  save();
  res.json(groupFor(req, req.group));
});

app.delete('/api/groups/:gid/families/:family', requireOrganizer, (req, res) => {
  const family = req.params.family.toLowerCase();
  // Removing a family only ever makes matching easier
  for (const m of req.group.members) {
    if (m.family && m.family.toLowerCase() === family) m.family = null;
  }
  save();
  res.json(groupFor(req, req.group));
});

// Product catalog
const PRODUCTS_DOWN = "Couldn't reach the gift catalog right now. Check your internet connection and try again.";

app.get('/api/products', async (req, res) => {
  try {
    res.json(await getProducts());
  } catch (err) {
    console.error('Product fetch failed:', err.message);
    res.status(502).json({ error: PRODUCTS_DOWN });
  }
});

// Exchange rates for showing prices in other currencies
app.get('/api/rates', async (req, res) => {
  try {
    res.json(await getRates());
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Wishlist: picked from the product catalog. We store a snapshot of the
// product so wishlists still show even if the catalog is unreachable later.
const MAX_WISHLIST = 60;

// A wishlist item the person typed in themselves (not from the catalog)
function customItem(body, fallbackCurrency) {
  const name = clean(body.name).replace(/\s+/g, ' ');
  if (!name) throw new Error('Give your item a name.');
  if (name.length > 100) throw new Error('Keep the item name under 100 characters.');

  let link = clean(body.link);
  if (link) {
    if (!/^[a-z][a-z0-9+.-]*:/i.test(link)) link = 'https://' + link; // "amazon.ae/…" -> https://
    let url;
    try {
      url = new URL(link);
    } catch {
      throw new Error("That link doesn't look right. Paste the full web address.");
    }
    // Only normal web links: nothing like javascript: that could do harm when clicked
    if (!['http:', 'https:'].includes(url.protocol) || link.length > 500) {
      throw new Error('Links must be normal web addresses starting with http:// or https://');
    }
    link = url.toString();
  }

  let price = null;
  if (body.price !== undefined && body.price !== null && body.price !== '') {
    price = Number(String(body.price).replace(/,/g, ''));
    if (!Number.isFinite(price) || price < 0 || price > 10_000_000) throw new Error('Enter the price as a number, like 45 or 19.99.');
    price = Math.round(price * 100) / 100;
  }
  const currency = validCurrency(body.currency) ? body.currency : fallbackCurrency || 'USD';
  return { id: newId(), productId: null, custom: true, name, link: link || null, price, currency, image: null, category: null, brand: null };
}

app.post('/api/groups/:gid/members/:mid/wishlist', requireMember, async (req, res) => {
  if (req.member.wishlist.length >= MAX_WISHLIST) {
    return res.status(400).json({ error: `Your wishlist is full (${MAX_WISHLIST} items). Remove something first.` });
  }

  // Typed in by hand
  if (req.body.custom) {
    let item;
    try {
      item = customItem(req.body.custom, req.group.currency);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    if (req.member.wishlist.some((w) => w.name.toLowerCase() === item.name.toLowerCase())) {
      return res.status(400).json({ error: `${item.name} is already on your wishlist` });
    }
    req.member.wishlist.push(item);
    save();
    return res.status(201).json(withLivePrices(req.member.wishlist));
  }

  // From the catalog
  let product;
  try {
    product = await getProduct(req.body.productId);
  } catch {
    return res.status(502).json({ error: PRODUCTS_DOWN });
  }
  if (!product) return res.status(400).json({ error: 'Pick a product from the catalog' });
  if (req.member.wishlist.some((w) => w.productId === product.id)) {
    return res.status(400).json({ error: `${product.name} is already on your wishlist` });
  }
  const { id: productId, name, price, currency, image, category, brand, link } = product;
  req.member.wishlist.push({
    id: newId(), productId, name, currency, image, category, brand, link,
    // Amazon doesn't allow storing prices for long, so those are looked up live instead
    price: isLivePriced(productId) ? null : price,
  });
  save();
  res.status(201).json(withLivePrices(req.member.wishlist));
});

app.delete('/api/groups/:gid/members/:mid/wishlist/:wid', requireMember, (req, res) => {
  req.member.wishlist = req.member.wishlist.filter((w) => w.id !== req.params.wid);
  save();
  res.json(withLivePrices(req.member.wishlist));
});

// Draw settings: "Do not include family" can be changed at any time. Turned on midway, it
// applies to everyone who hasn't rolled yet; people who already rolled keep their match.
app.put('/api/groups/:gid/settings', requireOrganizer, (req, res) => {
  const g = req.group;
  const was = !!g.excludeFamily;
  g.excludeFamily = !!req.body.excludeFamily;
  if (g.excludeFamily && !was && !remainingCanFinish(g)) {
    g.excludeFamily = was;
    return res.status(400).json({
      error:
        "Can't turn this on now: some people who haven't rolled yet would have nobody outside their family left. " +
        'Reset the draw first if you want everyone to follow this rule.',
    });
  }
  save();
  res.json(groupFor(req, g));
});

// Organiser draws names for everyone who hasn't rolled yet (keeps existing rolls)
app.post('/api/groups/:gid/draw', requireOrganizer, (req, res) => {
  try {
    const g = req.group;
    if (!Object.keys(g.assignments || {}).length && 'excludeFamily' in req.body) {
      g.excludeFamily = !!req.body.excludeFamily;
    }
    g.assignments ||= {};
    const before = new Set(Object.keys(g.assignments));
    changeAssignments(g, () => drawRemaining(g));
    recordRules(g, Object.keys(g.assignments).filter((id) => !before.has(id)), { by: 'draw' });
    save();
    res.json(groupFor(req, g));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- organiser's draw check: needs the organiser login AND the password typed again ----------
async function confirmOrganizerPassword(req, res) {
  const key = `o:${req.group.id}`; // shares the organiser login's wrong-try lockout
  const mins = lockedFor(key);
  if (mins) {
    res.status(429).json({ error: lockMessage(mins) });
    return false;
  }
  const password = req.body?.password;
  if (typeof password === 'string' && (await verifySecret(password, req.group.organizerHash))) return true;
  const left = recordFailure(key);
  res.status(401).json({ error: left ? `Wrong organiser password. ${left} ${left === 1 ? 'try' : 'tries'} left.` : lockMessage(5) });
  return false;
}

app.post('/api/groups/:gid/check', requireOrganizer, async (req, res) => {
  if (!(await confirmOrganizerPassword(req, res))) return;
  res.json(checkDraw(req.group).report);
});

// Clear only the matches that have a real problem; those people roll again. Nobody is named.
app.post('/api/groups/:gid/check/fix', requireOrganizer, async (req, res) => {
  if (!(await confirmOrganizerPassword(req, res))) return;
  const g = req.group;
  const { problemGivers } = checkDraw(g);
  for (const id of problemGivers) {
    delete g.assignments[id];
    if (g.assignmentMeta) delete g.assignmentMeta[id];
  }
  if (problemGivers.length) save();
  res.json({ cleared: problemGivers.length, report: checkDraw(g).report });
});

app.delete('/api/groups/:gid/draw', requireOrganizer, (req, res) => {
  clearAssignments(req.group);
  save();
  res.json(groupFor(req, req.group));
});

// A person rolls their own recipient
app.post('/api/groups/:gid/members/:mid/roll', requireMember, (req, res) => {
  const g = req.group;
  g.assignments ||= {};
  if (g.assignments[req.member.id]) {
    return res.status(409).json({ error: "You've already rolled! Your Secret Santa is saved at the top of your page." });
  }
  try {
    const skipOwnFamily = req.body?.skipOwnFamily === true;
    const r = changeAssignments(g, () => rollFor(g, req.member, skipOwnFamily));
    recordRules(g, [req.member.id], { by: 'roll', ownChoice: skipOwnFamily && !!req.member.family });
    save();
    res.json({ id: r.id, name: r.name, wishlist: withLivePrices(r.wishlist) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Who am I buying for?
app.get('/api/groups/:gid/members/:mid/recipient', requireMember, (req, res) => {
  const a = req.group.assignments || {};
  if (!a[req.member.id]) return res.status(400).json({ error: "You haven't rolled for your Secret Santa yet" });
  const r = req.group.members.find((m) => m.id === a[req.member.id]);
  if (!r) return res.status(404).json({ error: 'Recipient not found, try redrawing' });
  res.json({ id: r.id, name: r.name, wishlist: withLivePrices(r.wishlist) });
});

// Serve the built React app in production
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(DIST_DIR, 'index.html')));
}

app.listen(PORT, (err) => {
  if (err) {
    console.error(`❌ Could not start on port ${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`🎅 Secret Santa server on http://localhost:${PORT}`);
  // Warm the product cache so the first visitor doesn't wait
  getProducts().catch((e) => console.warn('Could not preload products:', e.message));
});
