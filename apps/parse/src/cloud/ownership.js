'use strict';
/**
 * A client works on its own rows, whatever the row's ACL says.
 *
 * Clients save some classes straight to Parse with the user's session. A row's `user` pointer decides
 * whose library it shows up in, and Parse does not check it: without this, anyone could save a row into
 * somebody else's account, and a row that was once saved without an ACL was open to everybody.
 *
 * The servers use the master key and are not limited here.
 */
const OWNED_CLASSES = ['websites', 'userOptions', 'bookmarksToImport', 'ImportSession', 'files'];

const forbidden = (message) => new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, message);
const notFound = () => new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Object not found.');
const pointerTo = (user) => Parse.User.createWithoutData(user.id);

/** beforeSave: a new row belongs to whoever saves it; an existing one can't be taken, given away or opened up. */
// Addresses that carry script or content instead of naming a page. Same rule as the API's utils/safeLink.ts.
const isUnsafeLink = (url) => typeof url === 'string'
  && /^(?:javascript|vbscript|data|blob|file|filesystem|view-source):/i.test(url.replace(/[\u0000-\u0020\u007f-\u009f]/g, ''));

function guardOwnedSave(request) {
  if (request.master) return;
  const { object, original, user } = request;
  if (!user) throw forbidden('Sign in to save this.');
  // The link is followed later, also by the people a board is shared with.
  if (object.dirty('url') && isUnsafeLink(object.get('url'))) {
    throw new Parse.Error(Parse.Error.VALIDATION_ERROR, 'This is not the address of a page.');
  }

  if (!original) {
    const owner = object.get('user');
    if (owner && owner.id !== user.id) throw forbidden("Can't save to another account.");
    if (!owner) object.set('user', pointerTo(user));
    object.setACL(new Parse.ACL(pointerTo(user)));
    return;
  }

  if (original.get('user')?.id !== user.id) throw notFound();
  if (object.dirty('user') && object.get('user')?.id !== user.id) throw forbidden("Can't move this to another account.");
  if (object.dirty('ACL')) object.setACL(new Parse.ACL(pointerTo(user)));
}

/** beforeDelete: only the owner. */
function guardOwnedDelete(request) {
  if (request.master) return;
  if (!request.user || request.object.get('user')?.id !== request.user.id) throw notFound();
}

/** beforeFind and beforeSubscribe: only the signed-in user's rows; nothing at all without a session. */
function limitToOwner({ query, user, master }) {
  if (master) return;
  if (user) query.equalTo('user', pointerTo(user));
  else query.containedIn('objectId', []);
}

for (const className of OWNED_CLASSES) {
  Parse.Cloud.beforeFind(className, limitToOwner);
  // `websites` has a beforeSave and a beforeDelete of its own (newMain.js) that call the guards:
  // Parse keeps one trigger of each kind per class.
  if (className === 'websites') continue;
  Parse.Cloud.beforeSave(className, guardOwnedSave);
  Parse.Cloud.beforeDelete(className, guardOwnedDelete);
}
// Live updates are filtered by ACL alone, so a row without one would reach every subscriber.
for (const className of ['websites', 'userOptions', 'bookmarksToImport', 'ImportSession']) {
  Parse.Cloud.beforeSubscribe(className, limitToOwner);
}

// ---- feedback ---------------------------------------------------------------------------------

/** What the author of a feedback post may change. Its status, visibility and thread are the team's. */
const FEEDBACK_AUTHOR_FIELDS = new Set(['title', 'text', 'type', 'platform', 'icon']);

/** An administrator's `role` names the admin role; older installs list them in the role's `users`. */
async function isAdmin(user) {
  const full = await new Parse.Query(Parse.User).include('role').get(user.id, { useMasterKey: true });
  if (full.get('role')?.get('name') === 'admin') return true;
  const member = await new Parse.Query(Parse.Role).equalTo('name', 'admin').equalTo('users', full).first({ useMasterKey: true });
  return Boolean(member);
}

// A changed status emails the author and every subscriber (notifications.js), so it can't be anyone's to change.
Parse.Cloud.beforeSave('feedback', async (request) => {
  if (request.master) return;
  if (!request.user) throw forbidden('Sign in to save this.');
  if (await isAdmin(request.user)) return;
  if (request.original?.get('createdBy')?.id !== request.user.id) throw notFound();
  const refused = request.object.dirtyKeys().map((key) => key.split('.')[0]).find((key) => !FEEDBACK_AUTHOR_FIELDS.has(key));
  if (refused) throw forbidden(`You can't change ${refused}.`);
});
Parse.Cloud.beforeDelete('feedback', async (request) => {
  if (request.master) return;
  if (!request.user) throw notFound();
  if (request.object.get('createdBy')?.id === request.user.id) return;
  if (!(await isAdmin(request.user))) throw notFound();
});

// ---- AppMetrics -------------------------------------------------------------------------------

/** The apps send these before sign-in too, so the class takes rows from anyone: keep them small. */
const MAX_METRIC_BYTES = 512 * 1024;
Parse.Cloud.beforeSave('AppMetrics', (request) => {
  if (request.master) return;
  if (Buffer.byteLength(JSON.stringify(request.object.toJSON())) > MAX_METRIC_BYTES) {
    throw new Parse.Error(Parse.Error.OBJECT_TOO_LARGE, 'This payload is too large.');
  }
});

module.exports = { OWNED_CLASSES, guardOwnedSave, guardOwnedDelete, limitToOwner };
