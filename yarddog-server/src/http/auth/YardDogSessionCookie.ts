import { SessionCookie } from "@quantgebra/barnowl-http/SessionCookie.js";

// =====================================================================================================================
// the cookie that carries the secret of a YardDog login
export const YARDDOG_SESSION_COOKIE: SessionCookie = new SessionCookie("yarddog_session");
