'use strict';
/**
 * Who may touch each class with the public keys (the app id and JS key ship in every client, so
 * anything they allow, anyone can do).
 *
 * Parse creates a class the first time the API saves to it, open to everybody, and a row saved without an
 * ACL is then readable and writable by anyone. The rows here do carry owner ACLs where it matters, but one
 * forgotten ACL must not be enough to expose a class, so at every start:
 *
 *   - a class only the servers use gets no client permission at all, and is created that way if it does not
 *     exist yet (the API and cloud code use the master key, which skips these permissions);
 *   - a class clients read or write needs a signed-in user (cloud/ownership.js then limits them to their rows);
 *   - a class nobody listed here is left alone, with a warning in the log if it is open to everyone.
 *
 * Permissions are only ever taken away. One somebody tightened by hand stays as it is.
 *
 * A new class the API or cloud code saves to has to be listed here or in schema.js
 * (scripts/check-parse-classes.mjs fails CI otherwise).
 */
const OPS = ['find', 'get', 'count', 'create', 'update', 'delete', 'addField'];

/** Used by the API and cloud code only, always with the master key. */
const SERVER_CLASSES = [
  'websiteUrls', 'UsageStats', 'TaskExecution', 'Tags', 'WebsiteTags',
  'boards', 'boardBookmarks',
  'rssFeeds', 'rssItems', 'rssSubscriptions', 'rssReadMarks', 'rssReadLater', 'rssPublicFeeds',
  'digests', 'digestSettings', 'digestDevices',
  'automations', 'apiWebhooks', 'backupConfigs',
  'AppListings', 'DeletedAccount', 'emailSubscriptions', 'waitlist',
];

/** The same, but only found on databases with a longer history: locked when present, never created. */
const LEGACY_SERVER_CLASSES = [
  'analytics', 'AnalyticsUserResult', 'AnalyticsBatchSummary', 'TaskResult',
  'memorySnapshots', 'research', 'spaces', 'Tag',
];

const NOBODY = {};
const SIGNED_IN = { requiresAuthentication: true };
const every = (ops, value) => Object.fromEntries(ops.map((op) => [op, value]));

/** Classes clients use. An operation that is not listed keeps the permission it has. */
const CLIENT_ACCESS = {
  // Read and written with the user's session. `addField` is clientSchema.js's business.
  websites: every(['find', 'get', 'count', 'create', 'update', 'delete'], SIGNED_IN),
  userOptions: every(['find', 'get', 'count', 'create', 'update', 'delete'], SIGNED_IN),
  bookmarksToImport: every(['find', 'get', 'count', 'create', 'update', 'delete'], SIGNED_IN),
  ImportSession: every(['find', 'get', 'count', 'create', 'update', 'delete'], SIGNED_IN),
  files: every(['find', 'get', 'count', 'create', 'update', 'delete'], SIGNED_IN),
  // Read only.
  TagOccurrences: { ...every(['find', 'get', 'count'], SIGNED_IN), ...every(['create', 'update', 'delete', 'addField'], NOBODY) },
  plans: every(['create', 'update', 'delete', 'addField'], NOBODY),
  // Rows are made by the servers; their authors edit them (cloud/ownership.js says which columns).
  feedback: { ...every(['create', 'addField'], NOBODY), ...every(['update', 'delete'], SIGNED_IN) },
  // Roles are read by the servers and, through a row's ACL, by Parse itself. Only the servers make them:
  // a client that could would be able to take a name such as `instance-owner` first.
  _Role: every(['create', 'update', 'delete', 'addField'], NOBODY),
};

/** Parse's own classes, and the ones schema.js defines, look after themselves. */
const isManaged = (name) => name.startsWith('_') || require('./schema').definitions.some((d) => d.className === name);

const isOpen = (permission) => permission === undefined || permission === null || permission['*'] === true;

/**
 * The class permissions after applying `access`, or null when nothing changes. Pure, for tests.
 * An empty permission stays empty, and "signed in" only replaces "everybody".
 */
function tightened(current, access) {
  const clp = { ...(current || {}) };
  let changed = false;
  for (const [op, wanted] of Object.entries(access)) {
    const now = clp[op];
    if (Object.keys(wanted).length === 0) {
      if (now && Object.keys(now).length === 0) continue;
      clp[op] = {};
      changed = true;
    } else if (isOpen(now)) {
      const { '*': _everybody, ...rest } = now || {};
      clp[op] = { ...rest, ...wanted };
      changed = true;
    }
  }
  return changed ? clp : null;
}

async function applyClassAccess(Parse, log = console) {
  const existing = new Map((await Parse.Schema.all()).map((s) => [s.className, s.classLevelPermissions]));
  const locked = every(OPS, NOBODY);
  const changed = [];
  // One class that cannot be changed must not leave the others open.
  const attempt = async (name, work) => {
    try { await work(); } catch (e) { log.error(`[access] could not set the permissions of ${name}: ${e.message}`); }
  };
  const update = (name, access) => attempt(name, async () => {
    const clp = tightened(existing.get(name), access);
    if (!clp) return;
    const schema = new Parse.Schema(name);
    schema.setCLP(clp);
    await schema.update({ useMasterKey: true });
    changed.push(name);
  });

  for (const name of SERVER_CLASSES) {
    if (existing.has(name)) { await update(name, locked); continue; }
    await attempt(name, async () => {
      const schema = new Parse.Schema(name);
      schema.setCLP(locked);
      await schema.save({ useMasterKey: true });
      changed.push(name);
    });
  }
  for (const name of LEGACY_SERVER_CLASSES) if (existing.has(name)) await update(name, locked);
  for (const [name, access] of Object.entries(CLIENT_ACCESS)) if (existing.has(name)) await update(name, access);

  if (changed.length) log.log(`[access] tightened class permissions: ${changed.join(', ')}`);

  const known = new Set([...SERVER_CLASSES, ...LEGACY_SERVER_CLASSES, ...Object.keys(CLIENT_ACCESS)]);
  const open = [...existing].filter(([name, clp]) =>
    !known.has(name) && !isManaged(name) && ['find', 'get', 'create', 'update', 'delete'].some((op) => isOpen((clp || {})[op])));
  if (open.length) {
    log.warn(`[access] open to anyone with the public keys, and not a class WebBites knows: ${open.map(([n]) => n).join(', ')}. ` +
      'Close them in the Parse Dashboard unless a client of yours needs them.');
  }
  return { changed, open: open.map(([n]) => n) };
}

module.exports = { applyClassAccess, tightened, SERVER_CLASSES, LEGACY_SERVER_CLASSES, CLIENT_ACCESS, SIGNED_IN, OPS };
