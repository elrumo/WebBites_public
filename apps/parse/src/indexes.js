'use strict';
/**
 * MongoDB indexes for the classes that are not in schema.js (Parse creates those itself). Parse makes a
 * class the first time something is saved to it, with no index but `_id`, so every list read the whole
 * collection. Checked after each start: what is missing is built, what exists is left alone.
 *
 * Keys are MongoDB column names: a pointer `user` is stored as `_p_user`, `updatedAt` as `_updated_at`.
 *
 * `unique` ones also stop two servers writing the same row at once (apps/api/docs/rss-feature-architecture.md §1).
 * If the collection already holds duplicates, a plain index is built instead, so reads are fast either way.
 */
const { MongoClient } = require('mongodb');

const unique = { unique: true };
const INDEXES = {
  _Session: [[{ _session_token: 1 }]],
  // One App Store subscription, one account. Only accounts that have one are in it.
  _User: [[
    { appStoreOriginalTransactionId: 1 },
    { unique: true, partialFilterExpression: { appStoreOriginalTransactionId: { $type: 'string' } } },
  ]],
  websites: [
    [{ _p_user: 1, _updated_at: -1 }], // the apps' sync
    [{ _p_user: 1, _created_at: -1 }],
    [{ _p_user: 1, url: 1 }], // "is this page saved already?"
    [{ customId: 1 }],
    // The reminders task asks for what is due every few minutes. Only the few rows with a date are in it.
    [{ remindAt: 1 }, { sparse: true }],
  ],
  boards: [[{ _p_owner: 1, _updated_at: -1 }], [{ publicSlug: 1 }]],
  boardBookmarks: [[{ _p_board: 1, _created_at: -1 }], [{ _p_website: 1 }], [{ membershipKey: 1 }]],
  rssFeeds: [[{ feedUrl: 1 }, unique], [{ nextFetchAt: 1 }]],
  rssItems: [[{ dedupKey: 1 }, unique], [{ _p_feed: 1, publishedAt: -1, _id: -1 }]],
  rssSubscriptions: [[{ subscriptionKey: 1 }, unique], [{ _p_user: 1 }], [{ _p_feed: 1 }]],
  rssReadMarks: [[{ markKey: 1 }, unique], [{ _p_user: 1, _p_feed: 1 }]],
  rssReadLater: [[{ markKey: 1 }], [{ _p_user: 1, savedAt: -1, _id: -1 }]],
};

const DUPLICATE_KEY = 11000;
const NAMESPACE_NOT_FOUND = 26;

/** Never throws for one index: a server without it is slow, not broken. */
async function ensureIndexes(db, log = console, indexes = INDEXES) {
  for (const [name, wanted] of Object.entries(indexes)) {
    const collection = db.collection(name);
    const have = await collection.indexes().catch((e) => {
      if (e.code === NAMESPACE_NOT_FOUND) return [];
      throw e;
    });
    const keys = new Set(have.map((index) => JSON.stringify(index.key)));
    for (const [key, options] of wanted) {
      if (keys.has(JSON.stringify(key))) continue; // whoever made it, and whatever its name or options
      const label = `${name} ${JSON.stringify(key)}`;
      try {
        await collection.createIndex(key, options).catch((e) => {
          if (e.code !== DUPLICATE_KEY || !options) throw e;
          log.warn(`[indexes] ${label} cannot be unique, there are duplicate rows; building a plain one`);
          return collection.createIndex(key);
        });
        log.log(`[indexes] built ${label}`);
      } catch (e) {
        log.error(`[indexes] could not build ${label}: ${e.message}`);
      }
    }
  }
}

async function run(uri, log = console) {
  const client = new MongoClient(uri);
  try {
    await ensureIndexes(client.db(), log);
  } finally {
    await client.close();
  }
}

module.exports = { ensureIndexes, run, INDEXES };
