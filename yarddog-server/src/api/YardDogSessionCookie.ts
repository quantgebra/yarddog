import { SessionCookie } from "@quantgebra/barnowl-http/SessionCookie.js";

// the cookie name that carries the secret of a YardDog browser login session
export const YARDDOG_SESSION_COOKIE_NAME: string = "yarddog_session";

// =====================================================================================================================
// builds the YardDog session cookie helper for the server's configured HTTP security mode
export function createYardDogSessionCookie(isInsecureHttpAllowed: boolean = false): SessionCookie {
    return new SessionCookie(YARDDOG_SESSION_COOKIE_NAME, { isInsecureHttpAllowed });
}
