import Parse from "parse/node.js";
import { defineHandler, readBody, HTTPError, setHeader } from "nitro/h3";
import { requireCallerUserId } from "../../../utils/requireUser";
import { initParseForBoards } from "../../../utils/boardUtils";
import {
  anilistConfigured,
  readingConnection,
  readingConnect,
  syncReading,
  ownedBooks,
  readingWrite,
  resolveReading,
} from "../../../utils/readingLibrary";
import { readingState } from "../../../utils/readingState";
import {
  readingCSV,
  readingExport,
  readingIdentity,
} from "../../../utils/readingExchange";
import { getUserWithPlan, getBookmarkQuota } from "../../../utils/plans";
import { applyBook } from "../../../utils/book";
import { AniListError } from "../../../utils/anilist";

export default defineHandler(async (event) => {
  const userId = await requireCallerUserId(event);
  initParseForBoards();
  const body = (await readBody(event)) || {};
  try {
    if (body.action === "connect")
      return {
        authorizeUrl: await readingConnect(
          userId,
          body.client === "native" ? "native" : "web",
        ),
      };
    if (body.action === "sync") return await syncReading(userId);
    if (body.action === "disconnect")
      return await readingWrite(userId, async () => {
        const row = await readingConnection(userId);
        if (row) await row.destroy({ useMasterKey: true });
        return { success: true };
      });
    if (body.action === "resolve")
      return await resolveReading(userId, String(body.id || ""), body.choice);
    if (body.action === "edit")
      return await readingWrite(userId, async () => {
        const row = await new Parse.Query("websites")
          .equalTo("user", Parse.User.createWithoutData(userId))
          .equalTo("objectId", String(body.id || ""))
          .equalTo("type", "book")
          .notEqualTo("isDeleted", true)
          .first({ useMasterKey: true });
        if (!row)
          throw new HTTPError({
            statusCode: 404,
            statusMessage: "Book not found",
          });
        if (
          ![
            "PLANNING",
            "CURRENT",
            "COMPLETED",
            "PAUSED",
            "DROPPED",
            "REPEATING",
          ].includes(body.reading?.status)
        )
          throw new HTTPError({
            statusCode: 400,
            statusMessage: "Choose a reading status.",
          });
        const state = readingState(body.reading);
        row.set("reading", state);
        await row.save(null, { useMasterKey: true });
        return { reading: state };
      });
    if (body.action === "export")
      return {
        csv: readingExport(
          (await ownedBooks(userId))
            .filter((r) => r.get("book"))
            .map((r) => ({ book: r.get("book"), reading: r.get("reading") })),
        ),
      };
    if (body.action === "import")
      return await readingWrite(userId, async (guardLease) => {
        if (
          !["goodreads", "fable"].includes(body.provider) ||
          typeof body.csv !== "string"
        )
          throw new HTTPError({
            statusCode: 400,
            statusMessage: "Choose Goodreads or Fable and a CSV file.",
          });
        let parsed;
        try {
          parsed = readingCSV(body.csv, body.provider);
        } catch (error: any) {
          throw new HTTPError({
            statusCode: 400,
            statusMessage: error.message,
          });
        }
        const existing = await ownedBooks(userId),
          byURL = new Map<string, Parse.Object>();
        for (const row of existing) {
          const book = row.get("book");
          for (const key of book ? readingIdentity(book) : [row.get("url")])
            byURL.set(key, row);
        }
        const { user, plan } = await getUserWithPlan(userId);
        let remaining = getBookmarkQuota(user, plan).remaining;
        const result = {
          imported: 0,
          existing: 0,
          skipped: parsed.skipped,
          quotaSkipped: 0,
        };
        for (const item of parsed.items) {
          await guardLease();
          // Never overwrite an existing local reading state during an initial file import.
          if (readingIdentity(item.book).some((key) => byURL.has(key))) {
            result.existing++;
            continue;
          }
          if (remaining !== null && remaining <= 0) {
            result.quotaSkipped++;
            continue;
          }
          const row = new Parse.Object("websites");
          row.setACL(new Parse.ACL(user as Parse.User));
          row.set("user", user);
          row.set("url", item.book.url);
          row.set("tags", []);
          row.set("saveStage", "metadata");
          row.set("savedFrom", body.provider);
          applyBook(row, item.book);
          row.set("reading", item.reading);
          await row.save(null, { useMasterKey: true });
          for (const key of readingIdentity(item.book)) byURL.set(key, row);
          if (remaining !== null) remaining--;
          result.imported++;
        }
        return result;
      });
    if (body.action && body.action !== "status")
      throw new HTTPError({
        statusCode: 400,
        statusMessage: "Unknown library action",
      });
    const connection = await readingConnection(userId);
    return {
      anilist: {
        configured: anilistConfigured(),
        connected: Boolean(connection),
        name: connection?.get("name") || "",
        lastSyncAt: connection?.get("lastSyncAt") || null,
      },
      goodreads: { mode: "file" },
      fable: { mode: "file" },
    };
  } catch (error: any) {
    if (error instanceof AniListError) {
      if (error.retryAfter) setHeader(event, "Retry-After", error.retryAfter);
      throw new HTTPError({
        statusCode:
          error.status === 401 ? 409 : error.status === 429 ? 429 : 502,
        statusMessage: error.message,
      });
    }
    throw error;
  }
});
