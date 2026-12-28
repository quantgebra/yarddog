import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import { Database } from "@quantgebra/yarddog-server/server/Database.ts";
import { PermissionRecord } from "@quantgebra/yarddog-server/permissions/PermissionRecord.ts";
import type { PermissionDefinition } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import { PERMISSION_DEFINITIONS } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import { GrantRule, GrantRuleJsonSchema } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { LocalAuthentication } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import type { UserAndInviteLink } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import type { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import * as parseConfigModule from "@quantgebra/workdog-config/utils/parse-config.js";

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    grantsCoverWhatTheyAreMeantTo();
    rulesGiveGrantsToGroups();
    rulesAreReadAsTheyAreWritten();
    await permissionsAreKeptInTheDatabaseAsTheProgramHasThem();
    await theAdministratorsMayDoEverythingWithoutARule();

    console.log("All grant scenarios passed.");
}

// =====================================================================================================================
function grantsCoverWhatTheyAreMeantTo(): void {
    console.log("1. admin covers everything, any grant covers view, and a named subject must be the one asked");

    const admin: Grant = new Grant("admin", null);
    const deployToProd: Grant = new Grant("deploy-to", "env-prod", "environment");
    const deployAnywhere: Grant = new Grant("deploy-to", null);
    const deployShop: Grant = new Grant("deploy", "proj-shop", "project");
    const prodTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-prod",
        repositoryId: "repo-1",
    });
    const devTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-dev",
        repositoryId: "repo-1",
    });
    const shopTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-shop",
        repositoryId: "repo-1",
    });
    const blogTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-blog",
        repositoryId: "repo-1",
    });
    const shopWithoutRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-shop",
        repositoryId: null,
    });

    assert.equal(prodTarget.kind, "environment");
    assert.equal(prodTarget.id, "env-prod");
    assert.equal(prodTarget.parent?.kind, "config-repository");
    assert.equal(prodTarget.parent?.id, "repo-1");
    assert.equal(shopTarget.kind, "project");
    assert.equal(shopTarget.id, "proj-shop");
    assert.equal(shopTarget.parent?.kind, "config-repository");
    assert.equal(shopTarget.parent?.id, "repo-1");
    assert.equal(shopWithoutRepositoryTarget.parent, null);
    assert.equal(admin.doesCover("deploy-to", prodTarget), true);
    assert.equal(admin.doesCover("admin"), true);
    assert.equal(deployToProd.doesCover("view"), true);
    assert.equal(deployToProd.doesCover("deploy-to", prodTarget), true);
    assert.equal(deployToProd.doesCover("deploy-to", devTarget), false);
    assert.equal(deployToProd.doesCover("deploy-to"), false);
    assert.equal(deployToProd.doesCover("admin"), false);
    assert.equal(deployAnywhere.doesCover("deploy-to", devTarget), true);
    assert.equal(deployAnywhere.doesCover("deploy-to"), true);
    assert.equal(deployShop.doesCover("deploy", shopTarget), true);
    assert.equal(deployShop.doesCover("deploy", blogTarget), false);

    // a grant for a config repository covers the repository itself and what it holds, but not a missing or wrong parent
    const deployRepository: Grant = new Grant("deploy", "repo-1", "config-repository");
    const repositoryTarget: AuthorizationTarget = new AuthorizationTarget("config-repository", "repo-1");
    const otherRepositoryTarget: AuthorizationTarget = new AuthorizationTarget("config-repository", "repo-2");
    const shopInOtherRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-shop",
        repositoryId: "repo-2",
    });

    assert.equal(repositoryTarget.parent, null);
    assert.equal(deployRepository.doesCover("deploy", repositoryTarget), true);
    assert.equal(deployRepository.doesCover("deploy", otherRepositoryTarget), false);
    assert.equal(deployRepository.doesCover("deploy", shopTarget), true);
    assert.equal(deployRepository.doesCover("deploy", shopInOtherRepositoryTarget), false);
    assert.equal(deployRepository.doesCover("deploy", shopWithoutRepositoryTarget), false);
    assert.equal(deployShop.doesCover("deploy", shopInOtherRepositoryTarget), true);
    const cy: Actor = new Actor("u3", "cy", "Cy", "local", [], [deployRepository]);
    const projectTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-x",
        repositoryId: "repo-1",
    });
    const environmentTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-x",
        repositoryId: "repo-1",
    });

    assert.equal(cy.can("deploy", projectTarget), true);
    assert.equal(cy.can("deploy-to", environmentTarget), false);

    // the permission to deploy a project is not the permission to deploy to an environment, whatever the subject
    assert.equal(deployShop.doesCover("deploy-to", shopTarget), false);
    assert.equal(deployToProd.doesCover("deploy", prodTarget), false);

    // an id only matches with its kind, whether the grant names a project or an environment
    const projectNamedProdTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "env-prod",
        repositoryId: null,
    });
    const environmentNamedShopTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "proj-shop",
        repositoryId: null,
    });

    assert.equal(deployToProd.doesCover("deploy-to", projectNamedProdTarget), false);
    assert.equal(deployShop.doesCover("deploy", environmentNamedShopTarget), false);

    const actor: Actor = new Actor("u1", "alice", "Alice", "local", ["global-deployers"], [deployToProd, deployShop]);

    assert.equal(actor.can("view"), true);
    assert.equal(actor.can("deploy-to", prodTarget), true);
    assert.equal(actor.can("deploy-to", devTarget), false);
    assert.equal(actor.can("deploy", shopTarget), true);
    assert.equal(new Actor("u2", "bob", "Bob", "local", [], []).can("view"), false);
    console.log("PASS\n");
}

// =====================================================================================================================
function rulesGiveGrantsToGroups(): void {
    console.log("2. a rule gives its grants to the members of its role");

    const rules: GrantRule[] = [
        new GrantRule("global-deployers", [new Grant("deploy", null)]),
        new GrantRule("prod-deployers", [new Grant("deploy-to", "env-prod", "environment")]),
    ];
    const permissions: (roles: string[]) => string[] = (roles: string[]) =>
        GrantRule.grantsFor(rules, roles).map((grant) => `${grant.permission}:${grant.subjectId ?? "*"}`);

    assert.deepEqual(permissions(["global-deployers"]), ["deploy:*"]);
    assert.deepEqual(permissions(["global-deployers", "prod-deployers"]), ["deploy:*", "deploy-to:env-prod"]);
    assert.deepEqual(permissions(["other"]), []);
    assert.deepEqual(permissions([]), []);
    console.log("PASS\n");
}

// =====================================================================================================================
function rulesAreReadAsTheyAreWritten(): void {
    console.log("3. a rule names a role and gives it at least one grant, and has nothing else in it");

    const parse: (rule: object) => unknown = (rule: object) => {
        return parseConfigModule.parseConfig(GrantRuleJsonSchema, rule, "Invalid rule");
    };

    assert.deepEqual(
        parse({
            role: "ops",
            grants: [{ permission: "deploy-to", subject: "env-prod", subjectKind: "environment" }],
        }),
        {
            role: "ops",
            grants: [{ permission: "deploy-to", subject: "env-prod", subjectKind: "environment" }],
        },
    );
    assert.throws(
        () => parse({ role: "x", provider: "nobody", grants: [{ permission: "view" }] }),
        /Unrecognized key: "provider"/,
    );
    assert.throws(() => parse({ role: "x", grants: [] }), /grants/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function permissionsAreKeptInTheDatabaseAsTheProgramHasThem(): Promise<void> {
    console.log("4. the database has the permissions that the program has, and retires one that it no longer has");

    const database: Database = await Database.open(":memory:");

    try {
        await database.entityManager().transactional(
            (entityManager: EntityManager) => PermissionRecord.syncWith(entityManager, PERMISSION_DEFINITIONS),
        );
        await database.entityManager().transactional(
            (entityManager: EntityManager) => PermissionRecord.syncWith(entityManager, PERMISSION_DEFINITIONS),
        );

        const storedPermissions: PermissionRecord[] = await PermissionRecord.listAll(database.entityManager().fork());

        assert.deepEqual(
            storedPermissions.map((record) => record.name),
            ["admin", "deploy", "deploy-to", "sync-config", "view"],
        );
        assert.deepEqual(
            storedPermissions.map((record) => [record.name, record.subjectKinds]),
            [
                ["admin", []],
                ["deploy", ["project", "config-repository"]],
                ["deploy-to", ["environment", "config-repository"]],
                ["sync-config", ["config-repository"]],
                ["view", []],
            ],
        );
        assert.equal(storedPermissions.some((record) => record.isRetired), false);

        // a permission that the program stops having is retired and not deleted, so grants that name it can be read
        const withoutDeployTo: PermissionDefinition[] = PERMISSION_DEFINITIONS
            .filter((definition) => definition.name !== "deploy-to");

        await database.entityManager().transactional(
            (entityManager: EntityManager) => PermissionRecord.syncWith(entityManager, withoutDeployTo),
        );

        const permissionsAfter: PermissionRecord[] = await PermissionRecord.listAll(database.entityManager().fork());

        assert.equal(permissionsAfter.length, 5);
        assert.deepEqual(
            permissionsAfter.filter((record) => record.isRetired).map((record) => record.name),
            ["deploy-to"],
        );

        // and it is made again, no longer retired, when the program has it again
        await database.entityManager().transactional(
            (entityManager: EntityManager) => PermissionRecord.syncWith(entityManager, PERMISSION_DEFINITIONS),
        );
        const restoredPermissions: PermissionRecord[] = await PermissionRecord.listAll(database.entityManager().fork());

        assert.equal(restoredPermissions.some((record) => record.isRetired), false);
    }
    finally {
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function theAdministratorsMayDoEverythingWithoutARule(): Promise<void> {
    console.log("5. the people in the role of the administrators may do everything, with no rule at all");

    const database: Database = await Database.open(":memory:");
    const permissions: Permissions = new Permissions();

    try {
        // the administrator was put in "administrators", and the viewer in "global-viewers", which no rule names here
        const administrator: UserRecord = await database.entityManager().transactional(
            (entityManager: EntityManager) => userInRole(entityManager, "root", "administrators"),
        );
        const viewer: UserRecord = await database.entityManager().transactional(
            (entityManager: EntityManager) => userInRole(entityManager, "look", "global-viewers"),
        );

        const administratorActor: Actor = await database.entityManager().transactional(
            (entityManager: EntityManager) => permissions.actorOfUser(entityManager, administrator),
        );
        const viewerActor: Actor = await database.entityManager().transactional(
            (entityManager: EntityManager) => permissions.actorOfUser(entityManager, viewer),
        );

        assert.equal(administratorActor.can("admin"), true);
        assert.deepEqual(administratorActor.roleNames, ["administrators"]);
        assert.equal(viewerActor.can("view"), false);
        assert.equal(viewerActor.can("admin"), false);
    }
    finally {
        await database.close();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
// makes an account with the user name and puts it in the role, which is made when it is not there yet, in the caller's
// transaction
async function userInRole(entityManager: EntityManager, username: string, roleName: string): Promise<UserRecord> {
    const localAuthentication: LocalAuthentication = new LocalAuthentication(new AuthService(60));
    const userAndInviteLink: UserAndInviteLink = await localAuthentication.invite(
        entityManager,
        null,
        {
            username,
            displayName: "",
        },
    );
    const result: UserRecord = userAndInviteLink.user;

    await RoleRecord.createMissing(entityManager, [roleName]);

    const roles: RoleRecord[] = await RoleRecord.listByNames(entityManager, [roleName]);

    for (const role of roles) {
        UserRoleRecord.create(entityManager, result.id, role.id);
    }

    return result;
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
