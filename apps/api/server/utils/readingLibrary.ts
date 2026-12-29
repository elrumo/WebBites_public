import { siteUrl } from "./site";
import { reconcileReading } from "./readingSyncEngine";
import Parse from "parse/node.js";
import { randomBytes } from "node:crypto";
import { HTTPError } from "nitro/h3";
import { initParseForBoards } from "./boardUtils";
import { encryptSecret, decryptSecret } from "./backupFormat";
import { getRedisClient, ensureRedisConnected } from "./redis";
import { getUserWithPlan, getBookmarkQuota } from "./plans";
import { applyBook, bookTarget } from "./book";
import {
  aniList,
  aniListBook,
  MANGA_FIELDS,
  SAVE_READING_MUTATION,
  readingVariables,
} from "./anilist";
import { readingState } from "./readingState";
import { safeFetch, readCappedBody } from "./safeUrl";

export const anilistConfigured = () =>
  Boolean(
    process.env.VITE_BACKEND_URL &&
    process.env.ANILIST_CLIENT_ID &&
    process.env.ANILIST_CLIENT_SECRET &&
    Buffer.from(process.env.BACKUP_ENCRYPTION_KEY || "", "base64").length ===
      32,
  );
export const anilistRedirect = () =>
  new URL(
    "v1/import/connect/anilist/callback",
    String(process.env.VITE_BACKEND_URL || ""),
  ).href;
const userPointer = (id: string) => Parse.User.createWithoutData(id);
export async function readingConnection(userId: string) {
  initParseForBoards();
  return new Parse.Query("readingConnections")
    .equalTo("user", userPointer(userId))
    .equalTo("provider", "anilist")
    .first({ useMasterKey: true });
}
export async function readingConnect(
  userId: string,
  client: "web" | "native" = "web",
) {
  if (!anilistConfigured())
    throw new HTTPError({
      statusCode: 503,
      statusMessage: "AniList is not configured on this server.",
    });
  const state = randomBytes(24).toString("base64url"),
    redis = getRedisClient();
  await ensureRedisConnected();
  await redis.set(
    `reading_oauth:${state}`,
    JSON.stringify({ userId, client }),
    { EX: 600 },
  );
  return `https://anilist.co/api/v2/oauth/authorize?${new URLSearchParams({ client_id: process.env.ANILIST_CLIENT_ID!, redirect_uri: anilistRedirect(), response_type: "code", state })}`;
}
/** Who a connection was started by, without using it up. */
export async function readingConnectOwner(state: string): Promise<{ userId: string; client: string }> {
  const redis = getRedisClient();
  await ensureRedisConnected();
  const stored = await redis.get(`reading_oauth:${state}`);
  if (!stored)
    throw new HTTPError({
      statusCode: 400,
      statusMessage: "Connection link expired. Start again.",
    });
  return JSON.parse(String(stored));
}
export const readingReturnUrl = (client: string, connected: boolean) =>
  client === "native"
    ? `webbites://reading?connected=${connected ? "1" : "0"}`
    : `${siteUrl()}/app?settings=true&readingConnect=${connected ? "anilist" : "denied"}`;
export async function finishReadingConnect(state: string, code: string | null) {
  const redis = getRedisClient();
  await ensureRedisConnected();
  const stored = await redis.getDel(`reading_oauth:${state}`);
  if (!stored)
    throw new HTTPError({
      statusCode: 400,
      statusMessage: "Connection link expired. Start again.",
    });
  const { userId, client } = JSON.parse(String(stored));
  if (!code) return { connected: false, client };
  const response = await safeFetch(
    "https://anilist.co/api/v2/oauth/token",
    {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id: process.env.ANILIST_CLIENT_ID,
        client_secret: process.env.ANILIST_CLIENT_SECRET,
        redirect_uri: anilistRedirect(),
      }),
    },
    0,
  );
  const body = await readCappedBody(response, 64000),
    data = body ? JSON.parse(body.toString()) : {};
  if (!response.ok || typeof data.access_token !== "string")
    throw new HTTPError({
      statusCode: 502,
      statusMessage: "AniList could not complete the connection.",
    });
  const { Viewer } = await aniList(
    "query { Viewer { id name } }",
    {},
    data.access_token,
  );
  if (!Number.isSafeInteger(Viewer?.id))
    throw new Error("AniList returned no viewer");
  await readingWrite(String(userId), async () => {
    const row =
      (await readingConnection(String(userId))) ||
      new Parse.Object("readingConnections");
    row.setACL(new Parse.ACL({}));
    row.set("user", userPointer(String(userId)));
    row.set("provider", "anilist");
    row.set("credentials", encryptSecret({ token: data.access_token }));
    row.set("viewerId", Viewer.id);
    row.set("name", String(Viewer.name || "").slice(0, 100));
    row.set(
      "expiresAt",
      new Date(
        Date.now() +
          Math.min(Number(data.expires_in) || 31536000, 31536000) * 1000,
      ),
    );
    await row.save(null, { useMasterKey: true });
  });
  return { connected: true, client };
}
export async function ownedBooks(userId: string) {
  initParseForBoards();
  const result: Parse.Object[] = [];
  let cursor = "";
  while (true) {
    const query = new Parse.Query("websites")
      .equalTo("user", userPointer(userId))
      .equalTo("type", "book")
      .notEqualTo("isDeleted", true)
      .ascending("objectId")
      .select(
        "book",
        "reading",
        "readingSync",
        "url",
        "siteTitle",
        "user",
        "type",
        "isDeleted",
      )
      .limit(100);
    if (cursor) query.greaterThan("objectId", cursor);
    const batch = await query.find({ useMasterKey: true });
    result.push(...batch);
    if (batch.length < 100) break;
    cursor = batch.at(-1)!.id!;
    if (result.length > 10000)
      throw new HTTPError({
        statusCode: 413,
        statusMessage: "Please sync a smaller library.",
      });
  }
  return result;
}
function mediaId(row: Parse.Object): number | null {
  const target = bookTarget(String(row.get("url") || ""));
  const id = Number(
    row.get("book")?.externalIds?.anilist ||
      (target?.source === "anilist" ? target.id : null),
  );
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** An explicit Sync action pulls additions and reconciles linked reading states in both directions. */
export async function syncReading(userId: string) {
  const redis = getRedisClient();
  await ensureRedisConnected();
  const lock = `reading_sync:${userId}`,
    owner = randomBytes(16).toString("hex");
  if ((await redis.set(lock, owner, { NX: true, EX: 300 })) !== "OK")
    throw new HTTPError({
      statusCode: 409,
      statusMessage: "A library sync is already running.",
    });
  const started = Date.now();
  const guardLease = async () => {
    if (Date.now() - started > 240000 || (await redis.get(lock)) !== owner)
      throw new HTTPError({
        statusCode: 409,
        statusMessage: "Sync paused. Run Sync again to continue.",
      });
  };
  try {
    const connection = await readingConnection(userId);
    if (!connection || connection.get("expiresAt")?.getTime() <= Date.now())
      throw new HTTPError({
        statusCode: 409,
        statusMessage: "Reconnect AniList to sync.",
      });
    const { token } = decryptSecret<{ token: string }>(
      connection.get("credentials"),
    );
    const all: any[] = [];
    for (let page = 1; page <= 40; page++) {
      await guardLease();
      const data = await aniList(
        `query($user:Int!,$page:Int!){Page(page:$page,perPage:50){pageInfo{hasNextPage} mediaList(userId:$user,type:MANGA){status progress progressVolumes score(format:POINT_10) updatedAt media{${MANGA_FIELDS}}}}}`,
        { user: connection.get("viewerId"), page },
        token,
      );
      if (
        !Array.isArray(data.Page?.mediaList) ||
        typeof data.Page?.pageInfo?.hasNextPage !== "boolean"
      )
        throw new Error("Incomplete AniList response");
      all.push(...data.Page.mediaList);
      if (!data.Page.pageInfo.hasNextPage) break;
      if (page === 40)
        throw new HTTPError({
          statusCode: 413,
          statusMessage: "AniList library exceeds the current sync limit.",
        });
    }
    const ignoredRemoteIds = new Set<number>();
    let trashCursor = "";
    for (let page = 0; page < 100; page++) {
      await guardLease();
      const query = new Parse.Query("websites")
        .equalTo("user", userPointer(userId))
        .equalTo("type", "book")
        .equalTo("isDeleted", true)
        .ascending("objectId")
        .select("book", "url")
        .limit(100);
      if (trashCursor) query.greaterThan("objectId", trashCursor);
      const rows = await query.find({ useMasterKey: true });
      for (const row of rows) {
        const id = mediaId(row);
        if (id) ignoredRemoteIds.add(id);
      }
      if (rows.length < 100) break;
      trashCursor = rows.at(-1)!.id!;
      if (page === 99)
        throw new HTTPError({
          statusCode: 413,
          statusMessage: "Please reduce the trash before syncing this library.",
        });
    }
    const local = await ownedBooks(userId);
    const { user, plan } = await getUserWithPlan(userId);
    let remaining = getBookmarkQuota(user, plan).remaining;
    const result = await reconcileReading({
      rows: local,
      entries: all,
      ignoredRemoteIds,
      viewerId: connection.get("viewerId"),
      guard: guardLease,
      idOf: (row) => mediaId(row as Parse.Object),
      create: async (entry) => {
        const book = aniListBook(entry.media);
        if (!book) return {};
        if (remaining !== null && remaining <= 0) return { quota: true };
        const row = new Parse.Object("websites");
        row.setACL(new Parse.ACL(user as Parse.User));
        row.set("user", user);
        row.set("url", book.url);
        row.set("tags", []);
        row.set("savedFrom", "anilist");
        row.set("saveStage", "metadata");
        applyBook(row, book);
        const state = readingState(entry);
        row.set("reading", state);
        row.set("readingSync", {
          anilist: { viewerId: connection.get("viewerId"), state },
        });
        await row.save(null, { useMasterKey: true });
        if (remaining !== null) remaining--;
        return { row };
      },
      push: async (id, state) => {
        const saved = await aniList(
          SAVE_READING_MUTATION,
          readingVariables(id, state),
          token,
        );
        if (!saved.SaveMediaListEntry?.id)
          throw new Error("AniList did not confirm the update");
      },
      persist: async (row, state) => {
        const saved = row as Parse.Object;
        saved.set("reading", state);
        saved.set("readingSync", {
          ...(saved.get("readingSync") || {}),
          anilist: { viewerId: connection.get("viewerId"), state },
        });
        await saved.save(null, { useMasterKey: true });
      },
    });
    connection.set("lastSyncAt", new Date());
    await connection.save(null, { useMasterKey: true });
    return result;
  } finally {
    // Compare-and-delete: an expired lease must never release a newer run's lock.
    await redis
      .eval(
        "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",
        { keys: [lock], arguments: [owner] },
      )
      .catch(() => {});
  }
}

export async function readingWrite<T>(
  userId: string,
  work: (guardLease: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const redis = getRedisClient();
  await ensureRedisConnected();
  const key = `reading_sync:${userId}`,
    owner = randomBytes(16).toString("hex");
  if ((await redis.set(key, owner, { NX: true, EX: 300 })) !== "OK")
    throw new HTTPError({
      statusCode: 409,
      statusMessage:
        "A library operation is running. Try again when it finishes.",
    });
  const started = Date.now();
  const guardLease = async () => {
    if (Date.now() - started > 240000 || (await redis.get(key)) !== owner)
      throw new HTTPError({
        statusCode: 409,
        statusMessage: "Library operation paused. Please retry.",
      });
  };
  try {
    return await work(guardLease);
  } finally {
    await redis
      .eval(
        "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",
        { keys: [key], arguments: [owner] },
      )
      .catch(() => {});
  }
}

export async function resolveReading(
  userId: string,
  id: string,
  choice: unknown,
) {
  if (choice !== "local" && choice !== "remote")
    throw new HTTPError({
      statusCode: 400,
      statusMessage: "Choose which reading state to keep.",
    });
  return readingWrite(userId, async (guardLease) => {
    const connection = await readingConnection(userId);
    if (!connection)
      throw new HTTPError({
        statusCode: 409,
        statusMessage: "Reconnect AniList first.",
      });
    const row = await new Parse.Query("websites")
      .equalTo("objectId", id)
      .equalTo("user", userPointer(userId))
      .equalTo("type", "book")
      .notEqualTo("isDeleted", true)
      .first({ useMasterKey: true });
    if (!row || !mediaId(row))
      throw new HTTPError({
        statusCode: 404,
        statusMessage: "Linked manga not found.",
      });
    const { token } = decryptSecret<{ token: string }>(
        connection.get("credentials"),
      ),
      media = mediaId(row)!;
    const data = await aniList(
      "query($user:Int!,$media:Int!){MediaList(userId:$user,mediaId:$media){status progress progressVolumes score(format:POINT_10)}}",
      { user: connection.get("viewerId"), media },
      token,
    );
    if (choice === "remote" && !data.MediaList)
      throw new HTTPError({
        statusCode: 409,
        statusMessage: "This manga is not on AniList yet.",
      });
    const state = readingState(
      choice === "remote" ? data.MediaList : row.get("reading"),
    );
    await guardLease();
    if (choice === "local") {
      const saved = await aniList(
        SAVE_READING_MUTATION,
        readingVariables(media, state),
        token,
      );
      if (!saved.SaveMediaListEntry?.id)
        throw new Error("AniList did not confirm the update");
    }
    row.set("reading", state);
    row.set("readingSync", {
      ...(row.get("readingSync") || {}),
      anilist: { viewerId: connection.get("viewerId"), state },
    });
    await row.save(null, { useMasterKey: true });
    return { reading: state };
  });
}
