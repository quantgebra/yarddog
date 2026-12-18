import type * as express from "express";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { UserAndActor } from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";
import * as userLoginSessionAndActorsModule from "@quantgebra/barnowl-http/UserLoginSessionAndActors.js";

// =====================================================================================================================
// who does what a request without a person asks for, on a server with no authentication, which only tests have: the
// system itself, which may do everything
const SYSTEM_ACTOR: Actor = new Actor("system", "system", "System", "none", [], [new Grant("admin", null)]);

// =====================================================================================================================
// who made the request: the person who is logged in or whose api key the request carries, and, on a server without
// authentication, the system. Null when nobody is, which the gate in front of everything does not let happen.
export function actorOf(deployServer: DeployServer, response: express.Response): Actor | null {
    const userAndActor: UserAndActor<Actor> | null = userLoginSessionAndActorsModule.userAndActorOf(response);
    let result: Actor | null = userAndActor?.actor ?? null;

    if (result === null && deployServer.authService === null) {
        result = SYSTEM_ACTOR;
    }

    return result;
}
