import { defineHandler, getQuery, sendRedirect, HTTPError } from "nitro/h3";
import { finishReadingConnect } from "../../../../../utils/readingLibrary";
import { siteUrl } from "../../../../../utils/site";
export default defineHandler(async (event) => {
  const query = getQuery(event);
  if (typeof query.state !== "string" || query.state.length > 200)
    throw new HTTPError({
      statusCode: 400,
      statusMessage: "Invalid connection state.",
    });
  const result = await finishReadingConnect(
    query.state,
    typeof query.code === "string" && !query.error ? query.code : null,
  );
  return sendRedirect(
    event,
    result.client === "native"
      ? `webbites://reading?connected=${result.connected ? "1" : "0"}`
      : `${siteUrl()}/app?settings=true&readingConnect=${result.connected ? "anilist" : "denied"}`,
  );
});
