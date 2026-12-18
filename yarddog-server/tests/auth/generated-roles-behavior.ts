import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import { OidcProviderJsonSchema } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import { RoleService } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { SubjectChoice, SubjectDirectory } from "@quantgebra/yarddog-server/permissions/SubjectDirectory.ts";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { GeneratedRoles } from "@quantgebra/yarddog-server/permissions/GeneratedRoles.ts";
import { GrantRuleRecord } from "@quantgebra/yarddog-server/permissions/GrantRuleRecord.ts";
import { Permissions } from "@quantgebra/yarddog-server/permissions/Permissions.ts";
import { RuleService } from "@quantgebra/yarddog-server/permissions/RuleService.ts";

const ADMIN: Actor = new Actor("a1", "root", "Root", "local", ["administrators"], [new Grant("admin", null)]);

// =====================================================================================================================
// the config repositories, projects and environments of a configuration that changes as the test says
class FakeSubjects implements SubjectDirectory {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what there is now, by kind
    public subjects: Record<SubjectKind, SubjectChoice[]> = {
        "config-repository": [{ id: "repo-team", label: "Team" }],
        "project": [{ id: "proj-shop", label: "Online Shop" }],
        "environment": [{ id: "env-prod", label: "Prod" }, { id: "env-dev", label: "Dev" }],
    };

    // -----------------------------------------------------------------------------------------------------------------
    public subjectsOf(kind: SubjectKind): SubjectChoice[] {
        return this.subjects[kind];
    }
}

// =====================================================================================================================
// the world of the scenarios: an empty database, the core of authentication, the roles, what people may do with the
// roles that the server makes, the rules, and a configuration
type World = {
    database: Database;
    entityManager: EntityManager;
    authService: AuthService;
    roleService: RoleService;
    permissions: Permissions;
    generatedRoles: GeneratedRoles;
    ruleService: RuleService;
    subjects: FakeSubjects;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: Database = await Database.open(":memory:");
    const entityManager: EntityManager = database.entityManager();
    const permissions: Permissions = new Permissions();
    const authService: AuthService = new AuthService(480);
    const roleService: RoleService = new RoleService(permissions);
    const subjects: FakeSubjects = new FakeSubjects();

    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        const isNew: boolean = await RoleService.startUp(inner);

        await RuleService.startUp(inner, isNew);
    });

    const world: World = {
        database,
        entityManager,
        authService,
        roleService,
        permissions,
        generatedRoles: new GeneratedRoles(),
        ruleService: new RuleService(subjects),
        subjects,
    };

    try {
        await groupsAreMadeForWhatTheConfigurationHolds(world);
        await whatTheyAreGivenFollowsFromWhatTheyWereMadeFor(world);
        await aRenamedThingRenamesItsGroupAndKeepsItsPeople(world);
        await aThingThatIsGoneTakesItsGroupWhenNobodyIsInIt(world);
        await theGroupsOfTheServerCannotBeMadeOrNamedByHand(world);
    }
    finally {
        await database.close();
    }

    console.log("All generated role scenarios passed.");
}

// =====================================================================================================================
// the roles as the administrators' page lists them, by name
async function rolesByName(world: World): Promise<Map<string, RoleView>> {
    const views: RoleView[] = await world.entityManager.transactional(
        (entityManager: EntityManager) => world.roleService.list(entityManager),
    );

    return new Map(views.map((view) => [view.name, view]));
}

// =====================================================================================================================
// a user, put in the roles, and what they may do as the server finds them out from the cookie of a new login
async function loginOf(world: World, username: string, roles: string[]): Promise<Actor | null> {
    const loginSession: LoginSessionRecord = await world.entityManager.transactional(
        async (entityManager: EntityManager): Promise<LoginSessionRecord> => {
            const user: UserRecord = UserRecord.create(
                entityManager,
                {
                    id: `id-${username}`,
                    issuer: "local",
                    subject: username,
                    username,
                    displayName: username,
                    email: null,
                    isDisabled: false,
                    createdAt: new Date(),
                },
            );

            const roleRecords: RoleRecord[] = await RoleRecord.listByNames(entityManager, roles);

            await UserRoleRecord.setUserRoles(entityManager, user, roleRecords);

            return world.authService.createLoginSession(entityManager, user, "local", []);
        },
    );
    const result: Actor | null = await actorOf(world, loginSession.token);

    return result;
}

// =====================================================================================================================
// what the person who holds the cookie of a login may do, null when it is not a login
async function actorOf(world: World, token: string): Promise<Actor | null> {
    const result: Actor | null = await world.entityManager.transactional(
        async (entityManager: EntityManager): Promise<Actor | null> => {
            let result: Actor | null = null;
            const loginSession: LoginSessionRecord | null = await world.authService.getLoginSessionForToken(
                entityManager,
                token,
            );

            if (loginSession !== null) {
                const user: UserRecord | null = await loginSession.getUser(entityManager);

                if (user !== null) {
                    result = await world.permissions.actorOfLogin(entityManager, user, loginSession);
                }
            }

            return result;
        },
    );

    return result;
}

// =====================================================================================================================
async function groupsAreMadeForWhatTheConfigurationHolds(world: World): Promise<void> {
    console.log("1. a role is made for each config repository, project and environment, and again changes nothing");

    await world.entityManager.transactional(
        (entityManager: EntityManager) => world.generatedRoles.sync(entityManager, world.subjects),
    );
    await world.entityManager.transactional(
        (entityManager: EntityManager) => world.generatedRoles.sync(entityManager, world.subjects),
    );

    // the roles that the default rules name are there too, and they are not made by the server
    const roles: Map<string, RoleView> = await rolesByName(world);
    const generatedRoleNames: string[] = [...roles.values()].filter(
        (role) => role.isGenerated,
    ).map((role) => role.name);

    assert.deepEqual(
        generatedRoleNames,
        ["environment:dev", "environment:prod", "project:online-shop", "repository:team"],
    );
    assert.equal(roles.get("project:online-shop")?.description, "may deploy the project Online Shop");
    assert.equal(roles.get("environment:prod")?.description, "may deploy to the environment Prod");
    assert.match(roles.get("repository:team")?.description ?? "", /everything in the config repository Team/);
    assert.equal(roles.get("administrators")?.isGenerated, false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function whatTheyAreGivenFollowsFromWhatTheyWereMadeFor(world: World): Promise<void> {
    console.log("2. a role of a project, of an environment and of a config repository are given what they are for");

    const project: Actor | null = await loginOf(world, "pat", ["project:online-shop"]);
    const shopTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-shop",
        repositoryId: "repo-team",
    });
    const otherProjectTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-other",
        repositoryId: "repo-team",
    });
    const prodTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-prod",
        repositoryId: "repo-team",
    });

    assert.equal(project?.can("deploy", shopTarget), true);
    assert.equal(project?.can("deploy", otherProjectTarget), false);
    assert.equal(project?.can("deploy-to", prodTarget), false);

    const environment: Actor | null = await loginOf(world, "eve", ["environment:prod"]);
    const devTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-dev",
        repositoryId: "repo-team",
    });

    assert.equal(environment?.can("deploy-to", prodTarget), true);
    assert.equal(environment?.can("deploy-to", devTarget), false);
    assert.equal(environment?.can("deploy", shopTarget), false);

    // both are needed to deploy, and they come from separate roles
    const both: Actor | null = await loginOf(world, "bo", ["project:online-shop", "environment:dev"]);
    const shopWithoutRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-shop",
        repositoryId: null,
    });
    const devWithoutRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-dev",
        repositoryId: null,
    });
    const prodWithoutRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-prod",
        repositoryId: null,
    });
    const canDeployShop: boolean = both?.can("deploy", shopWithoutRepositoryTarget) === true;
    const canDeployToDev: boolean = both?.can("deploy-to", devWithoutRepositoryTarget) === true;
    const canDeployToProd: boolean = both?.can("deploy-to", prodWithoutRepositoryTarget) === true;

    assert.equal(canDeployShop && canDeployToDev, true);
    assert.equal(canDeployShop && canDeployToProd, false);

    // a config repository's role is for everything that the repository holds, and nothing that another holds
    const repository: Actor | null = await loginOf(world, "rae", ["repository:team"]);
    const projectTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-x",
        repositoryId: "repo-team",
    });
    const environmentTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-x",
        repositoryId: "repo-team",
    });
    const projectInOtherRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: "proj-x",
        repositoryId: "repo-elsewhere",
    });
    const environmentWithoutRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-x",
        repositoryId: null,
    });

    const teamRepositoryTarget: AuthorizationTarget = new AuthorizationTarget("config-repository", "repo-team");
    const otherRepositoryTarget: AuthorizationTarget = new AuthorizationTarget("config-repository", "repo-elsewhere");

    assert.equal(repository?.can("deploy", projectTarget), true);
    assert.equal(repository?.can("deploy-to", environmentTarget), true);
    assert.equal(repository?.can("sync-config", teamRepositoryTarget), true);
    assert.equal(repository?.can("sync-config", otherRepositoryTarget), false);
    assert.equal(repository?.can("deploy", projectInOtherRepositoryTarget), false);
    assert.equal(repository?.can("deploy-to", environmentWithoutRepositoryTarget), false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aRenamedThingRenamesItsGroupAndKeepsItsPeople(world: World): Promise<void> {
    console.log("3. a thing that is renamed has its role renamed, with the people in it and what is mapped to it");

    await world.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
        const provider: OidcProviderRecord = OidcProviderRecord.create(
            entityManager,
            OidcProviderJsonSchema.parse({
                name: "idp",
                label: "The provider",
                issuer: "https://idp.example.test/",
                clientId: "id",
            }),
        );
        const role: RoleRecord | null = await RoleRecord.findByName(entityManager, "environment:prod");

        assert.ok(role !== null);
        RoleMappingRecord.create(entityManager, provider.id, "ops", role.id);
    });
    world.subjects.subjects.environment = [
        { id: "env-prod", label: "Production" },
        { id: "env-dev", label: "Dev" },
        { id: "env-qa", label: "QA" },
    ];
    await world.entityManager.transactional(
        (entityManager: EntityManager) => world.generatedRoles.sync(entityManager, world.subjects),
    );

    const roles: Map<string, RoleView> = await rolesByName(world);

    assert.equal(roles.has("environment:prod"), false);
    assert.equal(roles.has("environment:qa"), true);
    assert.equal(roles.get("environment:production")?.memberCount, 1);
    assert.deepEqual(roles.get("environment:production")?.mappedFrom, [{ providerName: "idp", providerGroup: "ops" }]);
    assert.equal(roles.get("environment:production")?.description, "may deploy to the environment Production");

    const eveLoginSession: LoginSessionRecord = await world.entityManager.transactional(
        async (entityManager: EntityManager): Promise<LoginSessionRecord> => {
            const eveRecord: UserRecord | null = await UserRecord.findById(entityManager, "id-eve");

            assert.ok(eveRecord !== null);

            return world.authService.createLoginSession(entityManager, eveRecord, "local", []);
        },
    );
    const eve: Actor | null = await actorOf(world, eveLoginSession.token);
    const prodTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: "env-prod",
        repositoryId: null,
    });

    assert.deepEqual(eve?.roleNames, ["environment:production"]);
    assert.equal(eve?.can("deploy-to", prodTarget), true);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aThingThatIsGoneTakesItsGroupWhenNobodyIsInIt(world: World): Promise<void> {
    console.log("4. the role of a thing that is gone is removed when nobody is in it, and is kept when somebody is");

    world.subjects.subjects.environment = [{ id: "env-prod", label: "Production" }];
    world.subjects.subjects.project = [];
    await world.entityManager.transactional(
        (entityManager: EntityManager) => world.generatedRoles.sync(entityManager, world.subjects),
    );

    const roles: Map<string, RoleView> = await rolesByName(world);

    // nobody was in the role of QA, which goes; a person is in the role of the environment dev and two are in the
    // role of the project, which stay though what they were made for is gone
    assert.equal(roles.has("environment:qa"), false);
    assert.equal(roles.get("environment:dev")?.memberCount, 1);
    assert.equal(roles.get("project:online-shop")?.memberCount, 2);
    console.log("PASS\n");
}

// =====================================================================================================================
async function theGroupsOfTheServerCannotBeMadeOrNamedByHand(world: World): Promise<void> {
    console.log("5. the roles that the server makes have reserved names and their own descriptions, and no rules");

    const refusal: (work: Promise<unknown>) => Promise<string> = async (work: Promise<unknown>) => {
        let result: string = "";

        await work.catch((error: unknown) => {
            result = error instanceof AuthError ? error.message : String(error);
        });

        return result;
    };

    assert.match(
        await refusal(world.entityManager.transactional(
            (entityManager: EntityManager) => world.roleService.create(
                entityManager,
                {
                    name: "project:mine",
                    description: "",
                },
            ),
        )),
        /kept for the roles that the server makes/,
    );
    const ruleFor: (role: string) => Promise<unknown> = async (role: string) => world.entityManager.transactional(
        (entityManager: EntityManager) => world.ruleService.addRule(
            entityManager,
            {
                roleName: role,
                permission: "view",
                subjectKindAndId: "",
            },
        ),
    );

    assert.match(await refusal(ruleFor("repository:team")), /a role that the server made/);
    assert.match(
        await refusal(world.entityManager.transactional(
            (entityManager: EntityManager) => world.roleService.changeDescription(
                entityManager,
                "repository:team",
                "mine now",
            ),
        )),
        /writes its description itself/,
    );
    assert.match(await refusal(ruleFor("nothing")), /There is no role named "nothing"/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
