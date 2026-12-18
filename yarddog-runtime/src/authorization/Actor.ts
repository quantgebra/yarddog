import type { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import type { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { Permission } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";

// =====================================================================================================================
// who is making a request: the user, where the user's identity comes from, the roles the user is in, and what those
// roles allow. Everything that records who did something, and everything that decides whether it may be done, goes by
// an actor.
export class Actor {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier of the user, which never changes
    public readonly userId: string;
    // the name the user logs in with
    public readonly username: string;
    // the name shown for the user
    public readonly displayName: string;
    // who vouches for the user: "local" for accounts of this server, otherwise the issuer of an OIDC provider
    public readonly issuer: string;
    // the roles the user is in
    public readonly roleNames: string[];
    // what the user's roles allow
    public readonly grants: Grant[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        userId: string,
        username: string,
        displayName: string,
        issuer: string,
        roleNames: string[],
        grants: Grant[],
    ) {
        this.userId = userId;
        this.username = username;
        this.displayName = displayName;
        this.issuer = issuer;
        this.roleNames = roleNames;
        this.grants = grants;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the user may do something, for the typed target that it is about when that matters. A grant for the
    // target's config repository is looked at too; a target that is left out matches only grants that are not scoped.
    public can(permission: Permission, target: AuthorizationTarget | null = null): boolean {
        return this.grants.some((grant) => grant.doesCover(permission, target));
    }
}
