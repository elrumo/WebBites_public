// Live updates for shared boards. A visitor cannot subscribe to a board's own
// rows (boardBookmarks are owner-only, boardGifts master-key-only), so a shared
// board gets `boardPulses` rows that carry nothing but a counter. The public
// board route (apps/api `v1/public/boards/[publicSlug]`) gives their ids to a
// visitor it has let in; the page subscribes to them by id over LiveQuery and
// refetches through that route when `rev` moves. Gifts have a pulse of their
// own, given only to those who may see gifts, so a wishlist's owner cannot
// tell when someone claims one before the reveal.

const bump = (boardId, kind) => {
    if (!boardId) return;
    // Not awaited: the write that caused it should not wait on its watchers.
    new Parse.Query('boardPulses')
        .equalTo('board', { __type: 'Pointer', className: 'boards', objectId: boardId })
        .equalTo('kind', kind)
        .find({ useMasterKey: true })
        .then((pulses) => Promise.all(pulses.map((pulse) => {
            pulse.increment('rev');
            return pulse.save(null, { useMasterKey: true });
        })))
        .catch((error) => console.error('[boardPulses] bump failed:', error?.message || error));
};

// Adding, removing, trashing and restoring (a soft delete) all write a
// membership; a rename or a new color writes the board.
Parse.Cloud.afterSave('boardBookmarks', ({ object }) => bump(object.get('board')?.id, 'items'));
Parse.Cloud.afterDelete('boardBookmarks', ({ object }) => bump(object.get('board')?.id, 'items'));
Parse.Cloud.afterSave('boards', ({ object }) => bump(object.id, 'items'));
Parse.Cloud.afterSave('boardGifts', ({ object }) => bump(object.get('board')?.id, 'gifts'));
Parse.Cloud.afterDelete('boardGifts', ({ object }) => bump(object.get('board')?.id, 'gifts'));

// LiveQuery checks the class's `find` permission when a client subscribes, so
// it has to be public (schema.js). The id is the key: a client may subscribe
// to one pulse by its objectId and nothing wider, and may not read pulses
// over REST at all.
Parse.Cloud.beforeSubscribe('boardPulses', ({ query }) => {
    const where = query.toJSON().where || {};
    if (Object.keys(where).length !== 1 || typeof where.objectId !== 'string') {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Subscribe to one board pulse by its id');
    }
});
Parse.Cloud.beforeFind('boardPulses', ({ master }) => {
    if (!master) throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Permission denied');
});
