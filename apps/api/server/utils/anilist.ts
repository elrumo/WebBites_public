import { safeFetch, readCappedBody } from "./safeUrl";
import type { ReadingState } from "./readingState";
import { normalizeBook, type Book } from "./book";
export const MANGA_FIELDS = `id type format title { english romaji native } description coverImage { large } siteUrl chapters volumes genres staff(perPage:5) { nodes { name { full } } }`;
export class AniListError extends Error {
  constructor(
    public status: number,
    public retryAfter: string | null = null,
  ) {
    super(
      status === 401
        ? "Reconnect AniList to continue."
        : "AniList is unavailable. Try again later.",
    );
  }
}
export async function aniList(
  query: string,
  variables: Record<string, unknown> = {},
  token?: string,
  request: typeof safeFetch = safeFetch,
): Promise<any> {
  const response = await request(
    "https://graphql.anilist.co",
    {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    },
    0,
  );
  if (!response.ok)
    throw new AniListError(
      response.status,
      response.headers.get("retry-after"),
    );
  const body = await readCappedBody(response, 2_000_000);
  if (!body) throw new Error("AniList response too large");
  const data = JSON.parse(body.toString());
  if (data.errors?.length || !data.data)
    throw new AniListError(
      [401, 429].includes(Number(data.errors?.[0]?.status))
        ? Number(data.errors[0].status)
        : 502,
      response.headers.get("retry-after"),
    );
  return data.data;
}
export function aniListBook(media: any): Book | null {
  if (
    !media ||
    media.type !== "MANGA" ||
    !Number.isSafeInteger(media.id) ||
    media.id <= 0
  )
    return null;
  return normalizeBook({
    id: String(media.id),
    source: "anilist",
    url: `https://anilist.co/manga/${media.id}`,
    kind: media.format === "NOVEL" ? "book" : "manga",
    title: media.title?.english || media.title?.romaji || media.title?.native,
    description:
      typeof media.description === "string"
        ? media.description.replace(/<[^>]*>/g, "")
        : "",
    authors: media.staff?.nodes?.map((n: any) => n.name?.full),
    cover: media.coverImage?.large,
    subjects: media.genres,
    externalIds: { anilist: String(media.id) },
    chapters: media.chapters,
    volumes: media.volumes,
  });
}

/** scoreRaw is independent of the user's AniList display score format. */
export const SAVE_READING_MUTATION =
  "mutation($id:Int!,$status:MediaListStatus,$progress:Int,$volumes:Int,$scoreRaw:Int){SaveMediaListEntry(mediaId:$id,status:$status,progress:$progress,progressVolumes:$volumes,scoreRaw:$scoreRaw){id}}";
export function readingVariables(id: number, state: ReadingState) {
  return {
    id,
    status: state.status,
    progress: state.progress,
    volumes: state.volumes,
    scoreRaw: Math.round(state.score * 10),
  };
}
