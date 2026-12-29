import { defineHandler, getQuery, sendRedirect } from "nitro/h3";
import {
  finishReadingConnect,
  readingConnectOwner,
  readingReturnUrl,
} from "../../../../../utils/readingLibrary";
import { connectAnswer, connectPage } from "../../../../../utils/connectConfirm";

// Shows which account is being connected; the button on the page posts to the same path.
export default defineHandler(async (event) => {
  const { code, state } = connectAnswer(getQuery(event));
  if (!code) {
    const { client } = await finishReadingConnect(state, null);
    return sendRedirect(event, readingReturnUrl(client, false));
  }
  const { userId, client } = await readingConnectOwner(state);
  return connectPage(event, {
    service: "AniList",
    gives: "read and update your AniList library",
    userId,
    code,
    state,
    cancel: readingReturnUrl(client, false),
  });
});
