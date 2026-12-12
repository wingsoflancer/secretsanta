// Logins for Secret Santa.
//
// - A group can only be seen after entering its join code (shared by the organiser).
// - Each person protects their name with a PIN they choose the first time they log in.
// - Each group has an organiser password, needed for organiser actions.
// - PINs/passwords are stored only as scrypt hashes; sessions are random tokens kept in an
//   HttpOnly cookie, and only a SHA-256 of each token is saved on the server.
// - Too many wrong attempts lock that login for a few minutes, so short PINs can't be guessed.

import crypto from 'node:crypto';

const COOKIE = 'santa_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000; // stay logged in for 30 days
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60 * 1000;

let db;
let save;

export function initAuth(database, saveFn) {
  db = database;
  save = saveFn;
  db.sessions ||= {};
  const now = Date.now();
  for (const [key, s] of Object.entries(db.sessions)) if (s.expires < now) delete db.sessions[key];
}

// ---------- hashing ----------
const scrypt = (secret, salt) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(String(secret).normalize('NFKC'), salt, 32, (err, key) => (err ? reject(err) : resolve(key)))
  );

export async function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(secret, salt);
  return `scrypt:${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifySecret(secret, stored) {
  const [scheme, saltHex, keyHex] = String(stored || '').split(':');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scrypt(secret, Buffer.from(saltHex, 'hex'));
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// ---------- sessions ----------
const tokenKey = (token) => crypto.createHash('sha256').update(token).digest('hex');

function readToken(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function setCookie(req, res, token, maxAgeMs) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure}`
  );
}

/**
 * The current browser's session, or null.
 * Shape: { joined: [gid], members: { gid: mid }, organizerOf: [gid], expires }
 */
export function getSession(req) {
  const token = readToken(req);
  if (!token) return null;
  const s = db.sessions[tokenKey(token)];
  if (!s || s.expires <= Date.now()) return null;
  s.joined ||= []; // sessions from before join codes
  return s;
}

/** Can this browser see the group at all? (joined with the code, or logged in to it) */
export function hasAccess(req, gid) {
  const s = getSession(req);
  return !!s && (s.joined.includes(gid) || s.organizerOf.includes(gid) || !!s.members[gid]);
}

export function joinGroup(req, res, gid) {
  const s = ensureSession(req, res);
  if (!s.joined.includes(gid)) s.joined.push(gid);
  save();
}

function ensureSession(req, res) {
  const existing = getSession(req);
  if (existing) {
    existing.expires = Date.now() + SESSION_MS;
    setCookie(req, res, readToken(req), SESSION_MS);
    return existing;
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const s = { joined: [], members: {}, organizerOf: [], expires: Date.now() + SESSION_MS };
  db.sessions[tokenKey(token)] = s;
  setCookie(req, res, token, SESSION_MS);
  return s;
}

export function loginMember(req, res, gid, mid) {
  ensureSession(req, res).members[gid] = mid; // one person per group per browser
  save();
}

export function loginOrganizer(req, res, gid) {
  const s = ensureSession(req, res);
  if (!s.organizerOf.includes(gid)) s.organizerOf.push(gid);
  save();
}

/**
 * Log out within a group:
 *   role 'member'    – sign the person out, but stay joined (the next person can pick their name)
 *   role 'organizer' – stop being organiser on this device
 *   role 'leave'     – forget the group on this device entirely
 * With no gid, log out of everything.
 */
export function logout(req, res, gid, role = 'leave') {
  const token = readToken(req);
  const s = getSession(req);
  if (!token || !s) return;
  if (gid) {
    if (role === 'member' || role === 'leave') delete s.members[gid];
    if (role === 'organizer' || role === 'leave') s.organizerOf = s.organizerOf.filter((g) => g !== gid);
    if (role === 'leave') s.joined = s.joined.filter((g) => g !== gid);
  }
  if (!gid || (!s.joined.length && !Object.keys(s.members).length && !s.organizerOf.length)) {
    delete db.sessions[tokenKey(token)];
    setCookie(req, res, '', 0);
  }
  save();
}

/** Sign a person out everywhere (PIN reset, or removed from the group). */
export function revokeMember(gid, mid) {
  for (const s of Object.values(db.sessions)) if (s.members[gid] === mid) delete s.members[gid];
}

/** Forget a deleted group in every session. */
export function revokeGroup(gid) {
  for (const s of Object.values(db.sessions)) {
    delete s.members[gid];
    s.organizerOf = s.organizerOf.filter((g) => g !== gid);
    s.joined = (s.joined || []).filter((g) => g !== gid);
  }
}

// ---------- brute-force protection ----------
const failures = new Map(); // key -> { count, until }

/** Minutes left on a lock, or 0 if not locked. */
export function lockedFor(key) {
  const f = failures.get(key);
  return f?.until > Date.now() ? Math.ceil((f.until - Date.now()) / 60000) : 0;
}

/** Record a wrong attempt; returns attempts left before a lock (0 = now locked). */
export function recordFailure(key, max = MAX_FAILURES, lockMs = LOCK_MS) {
  const now = Date.now();
  const f = failures.get(key) || { count: 0, until: 0, since: now };
  if (now - f.since > lockMs) {
    // old misses expire: count within a window that starts at the first miss
    f.count = 0;
    f.since = now;
  }
  f.count++;
  let left = max - f.count;
  if (left <= 0) {
    f.until = Date.now() + lockMs;
    f.count = 0;
    left = 0;
  }
  failures.set(key, f);
  return left;
}

export const clearFailures = (key) => failures.delete(key);

// ---------- join codes ----------
// No look-alike characters (0/O, 1/I/L), so codes are easy to read out and type
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A new random code like "SNOW-4K7P" (31^8 ≈ 850 billion possibilities). */
export function newJoinCode(taken = () => false) {
  for (;;) {
    let raw = '';
    for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    if (!taken(code)) return code;
  }
}

/** "snow 4k7p", "SNOW4K7P" and "SNOW-4K7P" all match. */
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- route guards ----------
/** The browser must have joined the group (req.group must be set). */
export function requireAccess(req, res, next) {
  if (hasAccess(req, req.group.id)) return next();
  res.status(403).json({ error: 'Enter the group code to see this group.', needLogin: 'join' });
}

/** Only the logged-in person themselves (req.group + req.member must be set). */
export function requireMember(req, res, next) {
  if (getSession(req)?.members[req.group.id] === req.member.id) return next();
  res.status(401).json({ error: `This page is private. Log in as ${req.member.name} to see it.`, needLogin: 'member' });
}

/** Only the group's organiser (req.group must be set). */
export function requireOrganizer(req, res, next) {
  if (!req.group.organizerHash) {
    return res.status(403).json({ error: 'Set an organiser password for this group first.', needLogin: 'organizer-setup' });
  }
  if (getSession(req)?.organizerOf.includes(req.group.id)) return next();
  res.status(401).json({ error: 'Only the organiser can do that. Log in as organiser first.', needLogin: 'organizer' });
}
