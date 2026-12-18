import type { EntityManager } from "@mikro-orm/core";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import type { RolePolicy } from "@quantgebra/barnowl-rbac/RolePolicy.js";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import { GeneratedRoles } from "@quantgebra/yarddog-server/permissions/GeneratedRoles.ts";
import { GrantRule } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { GrantRuleRecord } from "@quantgebra/yarddog-server/permissions/GrantRuleRecord.ts";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import type { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";

// =====================================================================================================================
// what people may do in YardDog: the role of the administrators, whose people may do everything, the rules that give
// other roles grants, and the grants of the roles that YardDog makes itself. It turns the user that the auth
// package found into the actor that the rest of the server asks, from the roles that it is in, and it is the policy
// that tells the rbac package which roles the rules use.
export class Permissions implements RolePolicy {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // what someone may do now from their directly assigned roles and the provider roles of their last login, optionally
    // capped to read-only (view) access for a read-only api key, read in the caller's transaction
    public async actorOfUser(
        entityManager: EntityManager,
        user: UserRecord,
        isReadOnly: boolean = false,
    ): Promise<Actor> {
        const roleNames: string[] = await RoleService.roleNamesOfUser(entityManager, user);
        const fullActor: Actor = await this.actorWithRoleNames(entityManager, user, roleNames);
        let result: Actor = fullActor;

        if (isReadOnly) {
            const readOnlyGrants: Grant[] = [];

            if (fullActor.can("view")) {
                readOnlyGrants.push(new Grant("view", null));
            }

            result = new Actor(
                user.id,
                user.username,
                user.displayName,
                user.issuer,
                roleNames,
                readOnlyGrants,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what someone may do now from their directly assigned roles and the provider roles of their login, read in the
    // caller's transaction
    public async actorOfLogin(
        entityManager: EntityManager,
        user: UserRecord,
        loginSession: LoginSessionRecord,
    ): Promise<Actor> {
        const roleNames: string[] = await RoleService.roleNamesOfLogin(entityManager, user, loginSession);
        const result: Actor = await this.actorWithRoleNames(entityManager, user, roleNames);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how many rules name each role, by role name, read in the caller's transaction
    public async ruleCountByRoleName(entityManager: EntityManager): Promise<Map<string, number>> {
        const result: Map<string, number> = new Map();
        const rules: GrantRule[] = await this.rulesIn(entityManager);

        for (const rule of rules) {
            result.set(rule.roleName, (result.get(rule.roleName) ?? 0) + 1);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the name is one that only the roles that the server makes can have
    public isReservedRoleName(name: string): boolean {
        return GeneratedRoles.isReservedName(name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what someone with the resolved roles may do: everything for an administrator, what the rules give their roles,
    // and what the roles that the server made give
    private async actorWithRoleNames(
        entityManager: EntityManager,
        user: UserRecord,
        roleNames: string[],
    ): Promise<Actor> {
        const rules: GrantRule[] = await this.rulesIn(entityManager);
        const generatedRoles: RoleRecord[] = await RoleRecord.listGenerated(entityManager, roleNames);
        const administration: Grant[] = [];

        if (roleNames.includes(RoleRecord.ADMINISTRATORS)) {
            administration.push(new Grant("admin", null));
        }

        const result: Actor = new Actor(
            user.id,
            user.username,
            user.displayName,
            user.issuer,
            roleNames,
            [
                ...administration,
                ...GrantRule.grantsFor(rules, roleNames),
                ...generatedRoles.flatMap((role) => GeneratedRoles.grantsOf(role)),
            ],
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rules that the database keeps, read in the caller's transaction
    private async rulesIn(entityManager: EntityManager): Promise<GrantRule[]> {
        const result: GrantRule[] = (await GrantRuleRecord.listRules(entityManager)).map(GrantRule.fromJson);

        return result;
    }
}
