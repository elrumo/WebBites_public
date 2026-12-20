/** Read-only manga search. Account authorization is only needed for list sync. */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const query =
    typeof body?.bookToSearch === "string"
      ? body.bookToSearch
          .replace(/[\u0000-\u001f\u007f]/g, " ")
          .trim()
          .slice(0, 100)
      : "";
  if (query.length < 2) return { books: [] };
  try {
    const result = await $fetch<any>("https://graphql.anilist.co", {
      method: "POST",
      timeout: 15000,
      retry: 0,
      body: {
        query: `query($search:String!){Page(perPage:20){media(search:$search,type:MANGA,format_in:[MANGA,ONE_SHOT],isAdult:false){id title{english romaji} coverImage{large} staff(perPage:3){nodes{name{full}}}}}}`,
        variables: { search: query },
      },
    });
    if (result.errors?.length) throw new Error("Provider failed");
    const seen = new Set<number>();
    return {
      books: (result.data?.Page?.media || [])
        .filter(
          (m: any) =>
            m &&
            Number.isSafeInteger(m.id) &&
            m.id > 0 &&
            !seen.has(m.id) &&
            seen.add(m.id),
        )
        .slice(0, 20)
        .map((m: any) => ({
          key: `/manga/${m.id}`,
          source: "anilist",
          kind: "manga",
          title: String(m.title?.english || m.title?.romaji || "Manga").slice(
            0,
            500,
          ),
          author_name: (m.staff?.nodes || []).map((n: any) =>
            String(n.name?.full || "").slice(0, 500),
          ),
          coverUrl: /^https:\/\//.test(m.coverImage?.large || "")
            ? m.coverImage.large
            : null,
        })),
    };
  } catch {
    throw createError({
      statusCode: 502,
      statusMessage: "Manga search is unavailable. Try again.",
    });
  }
});
