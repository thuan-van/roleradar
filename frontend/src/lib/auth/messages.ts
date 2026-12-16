/** In the URL when Auth.js redirects a blocked login to the login page. */
export const RATE_LIMITED_CODE = "rate_limited";

// Always the longest possible wait, and the same text whichever limit was reached and whether or
// not the email has an account. The windows are in src/server/rate-limit.ts.
export const TOO_MANY_LOGINS = "Too many login attempts. Wait 15 minutes and try again.";
export const TOO_MANY_SIGN_UPS =
  "Too many sign-ups from your network. Wait an hour and try again.";
export const SIGNED_UP_BUT_LIMITED =
  "Your account was created, but there were too many login attempts from your network. Wait 15 minutes, then log in.";
