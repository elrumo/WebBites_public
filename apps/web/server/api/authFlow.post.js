import Parse from 'parse/node';
import { ensureParseInitialized } from '../utils/parseRuntime'

// Waitlist entry limits. The questionnaire is three short free-text answers.
const MAX_EMAIL_LENGTH = 254
const MAX_NAME_LENGTH = 100
const MAX_QUESTIONNAIRE_JSON_LENGTH = 4000
// Something@something.tld, no spaces. Deliverability is the email's problem.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default defineEventHandler(async (event) => {
  ensureParseInitialized()

  // Normalize request body across web fetch and Tauri plugin-http
  let body;
  try {
    // 1) Try raw body first to avoid JSON parse exceptions
    let raw = await readRawBody(event);
    if (Buffer.isBuffer(raw)) {
      raw = raw.toString('utf-8');
    }

    if (typeof raw === 'string' && raw.length) {
      try {
        body = JSON.parse(raw);
      } catch (_) {
        // Not valid JSON; leave body undefined and try parsed body next
      }
    } else if (raw && typeof raw === 'object') {
      body = raw;
    }

    // 2) If still empty/null, try parsed body (may throw on invalid JSON)
    if (!body || (typeof body === 'object' && Object.keys(body).length === 0)) {
      try {
        body = await readBody(event);
      } catch (_) {
        // Swallow invalid JSON errors and continue with empty object
        body = {};
      }
    }

    // 3) Unwrap possible { type: 'Json', payload: {...} } structure
    if (body && typeof body === 'object' && 'payload' in body && body.type === 'Json') {
      body = body.payload;
    }
  } catch (error) {
    console.error('[authFlow] Error normalizing body:', error);
    body = {};
  }

  // Guard against non-object bodies
  if (!body || typeof body !== 'object') {
    body = {};
  }

  try {
      let funcName = body?.funcName || 'authFlow';
      let email = body.email ? body.email : null;
      let name = body.name ? body.name : null;
      let waitlistQuestionnaire = body.waitlistQuestionnaire ? body.waitlistQuestionnaire : null;
      let password = body.password ? body.password : null;
      let isNewUser = true;

      // Strings only. These go into master-key queries, and an object such as
      // `{"$regex": "^a"}` became the query: it listed waitlist rows (name,
      // email, questionnaire) and told the caller which emails have accounts.
      for (const value of [funcName, email, name, password]) {
          if (value !== null && typeof value !== 'string') {
              throw createError({ statusCode: 400, statusMessage: 'Invalid request' })
          }
      }

      const Waitlist = Parse.Object.extend('waitlist');

      if (funcName == 'isEmailOnWaitlist'){
          const waitlistQuery = new Parse.Query(Waitlist);
          waitlistQuery.equalTo("email", email);
          const rows = await waitlistQuery.find({ useMasterKey: true });
          // Only what the sign-up form needs: this route is anonymous, and the rows
          // also hold the person's questionnaire answers.
          const waitlistEntries = rows.map((row) => ({
              objectId: row.id,
              email: row.get('email'),
              name: row.get('name'),
              canCreateAccount: row.get('canCreateAccount') === true,
          }));
          return { waitlistEntries, canCreateAccount: waitlistEntries[0]?.canCreateAccount ?? false };
      }

      if (funcName == 'saveToWaitlist'){
          // An anonymous master-key write, so it takes only what the waitlist form sends
          // (AuthModal.vue: email, name, three questionnaire answers), at sizes a person
          // types, and one row per email.
          const cleanEmail = typeof email === 'string' ? email.trim() : ''
          if (!cleanEmail || cleanEmail.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(cleanEmail)) {
              throw createError({ statusCode: 400, statusMessage: 'A valid email is required' })
          }
          const cleanName = typeof name === 'string' ? name.trim() : ''
          if (cleanName.length > MAX_NAME_LENGTH) {
              throw createError({ statusCode: 400, statusMessage: 'Name is too long' })
          }
          if (waitlistQuestionnaire !== null) {
              const isPlainObject = typeof waitlistQuestionnaire === 'object' && !Array.isArray(waitlistQuestionnaire)
              const json = isPlainObject ? JSON.stringify(waitlistQuestionnaire) : ''
              if (!isPlainObject || json.length > MAX_QUESTIONNAIRE_JSON_LENGTH) {
                  throw createError({ statusCode: 400, statusMessage: 'Invalid questionnaire' })
              }
          }

          // Stored lower-cased; older rows may not be, so both spellings count as already on the list.
          const normalisedEmail = cleanEmail.toLowerCase()
          const existingQuery = new Parse.Query(Waitlist);
          existingQuery.containedIn("email", [...new Set([cleanEmail, normalisedEmail, email])]);
          if (await existingQuery.first({ useMasterKey: true })) {
              // Not an error for someone filling the form in twice: they are on the list.
              return { result: null, alreadyOnWaitlist: true }
          }

          const waitlist = new Waitlist();
          waitlist.set("email", normalisedEmail);
          waitlist.set("name", cleanName || null);
          waitlist.set("questionnaire", waitlistQuestionnaire);
          const result = await waitlist.save(null, { useMasterKey: true });

          // Only the new row's id, not every field.
          return { result: { objectId: result.id } }
      }

      const query = new Parse.Query(Parse.User);
      if (funcName == 'signup'){
          console.log("funcName: ", funcName);
          try {

              // TODO: Update to use Qstash
              let userObj = {
                  email: email,
                  username: name,
                  password: password
              }

              let newUser = await $fetch('/api/callBackend', { method: 'post', body: { endpoint: 'signUpUser', data: userObj }});

              // let newUser = await Parse.Cloud.run("signUpUser", {
              //     email: email,
              //     name: name,
              //     password: password
              // });

              isNewUser = true;

              return { isNewUser, newUser }
          } catch (error) {
              console.log("error signup:", error);
              return {error}
          }
      }

      if (funcName == 'findEmail'){
        console.log('email: ', email)
        const users = await query.equalTo("email", email).find({ useMasterKey: true });
        isNewUser = users.length == 0;

        return { isNewUser }
        // return {users}
      }

      return
  } catch (error) {
      console.log('error in saveWaitlist: ', error)
      throw error
  }
})
