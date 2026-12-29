import { defineHandler, sendRedirect } from "nitro/h3";
import {
  finishReadingConnect,
  readingReturnUrl,
} from "../../../../../utils/readingLibrary";
import { connectForm } from "../../../../../utils/connectConfirm";

export default defineHandler(async (event) => {
  const { code, state } = await connectForm(event);
  const { client, connected } = await finishReadingConnect(state, code);
  return sendRedirect(event, readingReturnUrl(client, connected), 303);
});
