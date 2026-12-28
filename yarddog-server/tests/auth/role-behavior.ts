import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import type { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import type { OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import type { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// the provider of the server with the name, as its database keeps it, read in a transaction of its own
async function providerOf(deployServer: DeployServer, name: string): Promise<OidcProviderSettings | undefined> {
    const record: OidcProviderRecord | null = await deployServer.entityManager.transactional(
        (entityManager: EntityManager) => OidcProviderRecord.findByName(entityManager, name),
    );
    const result: OidcProviderSettings | undefined = record?.toSettings();

    return result;
}

// =====================================================================================================================
// the world of the scenarios: a server with accounts of its own and a provider, an administrator, and someone who may
// only look
type World = {
    server: AuthenticatedServer;
    admin: TestBrowser;
    viewer: TestBrowser;
    token: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "roles-test-"));
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {
            providers: [
                {
                    name: "idp",
                    label: "The provider",
                    issuer: "https://idp.example.test/",
                    clientId: "id",
                },
            ],
        },
        "127.0.0.1",
        null,
        null,
        path.join(root, "auth"),
    );

    try {
        await authServersModule.createLocalUser(server, "root", ["administrators"], PASSWORD);
        await authServersModule.createLocalUser(server, "look", ["global-viewers"], PASSWORD);

        const admin: TestBrowser = new TestBrowser(server.baseUrl);
        const viewer: TestBrowser = new TestBrowser(server.baseUrl);

        assert.equal((await admin.login("root", PASSWORD)).status, 303);
        assert.equal((await viewer.login("look", PASSWORD)).status, 303);

        const world: World = {
            server,
            admin,
            viewer,
            token: await admin.csrfToken("/admin/roles"),
        };

        await theGroupsThatRulesNameAreThereAndOnlyAdministratorsSeeThem(world);
        await groupsAreAddedAndBadOnesAreRefused(world);
        await usersAndRulesCanOnlyNameGroupsThatExist(world);
        await providerGroupsAreRecordedAndGiveNothingUntilTheyAreMapped(world);
        await mappingsGiveTheMappedGroupAndTakeItAwayAgain(world);
        await usersAndRulesChooseGroupsFromListsOfTheOnesThatExist(world);
        await aGroupInUseCannotBeRemovedAndAFreeOneCan(world);
        await aConfigRepositoryGroupGivesAccessToWhatTheRepositoryHolds(world);
    }
    finally {
        await server.stop();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All role scenarios passed.");
}

// =====================================================================================================================
// posts a form as the administrator, with the token that makes it theirs
async function post(world: World, address: string, fields: Record<string, string | string[]>): Promise<Answer> {
    return world.admin.post(address, {
        _csrf: world.token,
        ...fields,
    });
}

// =====================================================================================================================
// what the server makes of a login that a provider vouched for, with the groups that it sent
async function loginFromTheProvider(world: World, groups: string[]): Promise<Actor | null> {
    const provider: OidcProviderSettings | undefined = await providerOf(world.server.deployServer, "idp");

    if (provider === undefined) {
        throw new Error("the provider is missing");
    }

    const loginSession: LoginSessionRecord | undefined = await world.server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => world.server.deployServer.oidcAuthentication?.login(
            entityManager,
            provider,
            {
                issuer: "https://idp.example.test/",
                subject: "sub-1",
                username: "ivy",
                displayName: "Ivy",
                email: null,
                groupNames: groups,
            },
        ),
    );

    return authServersModule.actorOfLogin(world.server.deployServer, loginSession?.token ?? "");
}

// =====================================================================================================================
// the id of the account "look", read in a transaction of its own
async function lookUserId(world: World): Promise<string> {
    const userId: string | null | undefined = await world.server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => world.server.deployServer.localAuthentication?.localUserId(
            entityManager,
            "look",
        ),
    );

    return userId ?? "";
}

// =====================================================================================================================
async function theGroupsThatRulesNameAreThereAndOnlyAdministratorsSeeThem(world: World): Promise<void> {
    console.log("1. the roles that the rules name are there from the start, and only administrators see them");

    const page: Answer = await world.admin.get("/admin/roles");

    assert.equal(page.status, 200);

    for (const name of ["administrators", "global-deployers", "global-viewers"]) {
        assert.match(page.text, new RegExp(`<code>${name}</code>`));
    }

    // the server has made a role for each project, environment and config repository that its configuration holds
    assert.match(page.text, /Roles the server made/);
    assert.match(page.text, /<code>project:fixture-project<\/code>/);
    assert.match(page.text, /<code>environment:dev<\/code>/);
    assert.match(page.text, /<code>repository:[a-z0-9-]+<\/code>/);
    assert.match(page.text, /href="\/admin\/roles"/);
    assert.equal((await world.viewer.get("/admin/roles")).status, 403);

    const viewerToken: string = await world.viewer.csrfToken("/account");

    assert.equal((await world.viewer.post("/admin/roles", { _csrf: viewerToken, name: "x" })).status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function groupsAreAddedAndBadOnesAreRefused(world: World): Promise<void> {
    console.log("2. a role is added and its description changed, and duplicates and bad names are refused");

    const addedAnswer: Answer = await post(world, "/admin/roles", { name: "ops", description: "the people on call" });

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /<code>ops<\/code>/);
    assert.match(addedAnswer.text, /value="the people on call"/);

    const duplicateAnswer: Answer = await post(world, "/admin/roles", { name: "ops" });

    assert.equal(duplicateAnswer.status, 400);
    assert.match(duplicateAnswer.text, /There is already a role named &quot;ops&quot;/);

    const badName: Answer = await post(world, "/admin/roles", { name: "not allowed!" });

    assert.equal(badName.status, 400);
    assert.match(badName.text, /is not a role name/);

    const changedAnswer: Answer = await post(
        world,
        "/admin/roles/description",
        { name: "ops", description: "on call" },
    );

    assert.equal(changedAnswer.status, 200);
    assert.match(changedAnswer.text, /value="on call"/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function usersAndRulesCanOnlyNameGroupsThatExist(world: World): Promise<void> {
    console.log("3. a user can only be put in a role that exists, and so can a rule be given to one");

    const userId: string = await lookUserId(world);
    const missingAnswer: Answer = await post(
        world,
        `/admin/users/${userId}/roles`,
        { roleNames: "global-viewers, typo" },
    );

    assert.equal(missingAnswer.status, 400);
    assert.match(missingAnswer.text, /There is no role named &quot;typo&quot;/);
    assert.equal((await post(world, `/admin/users/${userId}/roles`, { roleNames: "global-viewers, ops" })).status, 200);

    const rule: Answer = await post(world, "/admin/auth/rules", { roleName: "nonexistent", permission: "view" });

    assert.equal(rule.status, 400);
    assert.match(rule.text, /There is no role named &quot;nonexistent&quot;: add it on the Roles page first/);

    const invite: Answer = await post(
        world,
        "/admin/users/invite",
        {
            username: "newbie",
            displayName: "",
            roleNames: "typo",
        },
    );

    assert.equal(invite.status, 400);
    console.log("PASS\n");
}

// =====================================================================================================================
async function providerGroupsAreRecordedAndGiveNothingUntilTheyAreMapped(world: World): Promise<void> {
    console.log("4. the groups that a provider sends are recorded, and give nothing until they are mapped");

    const foundActor: Actor | null = await loginFromTheProvider(world, ["staff", "cloud-admins"]);

    assert.deepEqual(foundActor?.roleNames, []);
    assert.equal(foundActor?.can("view"), false);

    const page: Answer = await world.admin.get("/admin/roles");

    assert.match(page.text, /<code>staff<\/code>/);
    assert.match(page.text, /<code>cloud-admins<\/code>/);
    assert.match(page.text, /not mapped/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function mappingsGiveTheMappedGroupAndTakeItAwayAgain(world: World): Promise<void> {
    console.log("5. a mapping puts the provider's people in the role at once, and unmapping takes it away again");

    const mapping: Record<string, string> = {
        providerName: "idp",
        providerGroup: "staff",
        roleName: "global-viewers",
    };
    const mappedAnswer: Answer = await post(world, "/admin/roles/map", mapping);

    assert.equal(mappedAnswer.status, 200);
    assert.match(mappedAnswer.text, /<span class="muted">idp:<\/span> <code>staff<\/code>/);

    // two provider groups can be mapped to one role, and one provider group to two
    assert.equal((await post(world, "/admin/roles/map", { ...mapping, providerGroup: "everyone" })).status, 200);
    assert.equal((await post(world, "/admin/roles/map", { ...mapping, roleName: "ops" })).status, 200);

    const through: Actor | null = await loginFromTheProvider(world, ["staff", "cloud-admins"]);

    assert.deepEqual(through?.roleNames, ["global-viewers", "ops"]);
    assert.equal(through?.can("view"), true);

    // a mapping is only for a provider that is there, a role that is there, and a name
    assert.equal((await post(world, "/admin/roles/map", { ...mapping, providerName: "nobody" })).status, 400);
    assert.equal((await post(world, "/admin/roles/map", { ...mapping, roleName: "nothing" })).status, 400);
    assert.equal((await post(world, "/admin/roles/map", { ...mapping, providerGroup: " " })).status, 400);

    // the mapping is used at each request, so taking it away takes the role away from a login that is going on
    assert.equal((await post(world, "/admin/roles/unmap", mapping)).status, 200);
    assert.equal((await post(world, "/admin/roles/unmap", { ...mapping, roleName: "ops" })).status, 200);

    const actorAfter: Actor | null = await loginFromTheProvider(world, ["staff"]);

    assert.deepEqual(actorAfter?.roleNames, []);
    console.log("PASS\n");
}

// =====================================================================================================================
async function usersAndRulesChooseGroupsFromListsOfTheOnesThatExist(world: World): Promise<void> {
    console.log("6. users and rules choose roles from lists of the roles that exist, as a browser submits them");

    // the user role workbench has safe grouped checkboxes for every role, with current ones checked and server-made
    // roles set apart in their own group
    const userId: string = await lookUserId(world);
    const detail: Answer = await world.admin.get(`/admin/users/${userId}/roles`);

    assert.equal(detail.status, 200);
    assert.match(detail.text, /<input type="checkbox" name="roleNames" value="global-viewers" checked>/);
    assert.match(detail.text, /<input type="checkbox" name="roleNames" value="ops" checked>/);
    assert.match(detail.text, /<input type="checkbox" name="roleNames" value="administrators">/);
    assert.match(
        detail.text,
        /Roles made by the server[\s\S]*<input type="checkbox" name="roleNames" value="project:fixture-project">/,
    );

    // several choices are sent as one field with several values, and replace what the user was in
    const chosenAnswer: Answer = await post(
        world,
        `/admin/users/${userId}/roles`,
        { roleNames: ["global-viewers", "environment:dev"] },
    );

    assert.equal(chosenAnswer.status, 200);
    assert.match(chosenAnswer.text, /<input type="checkbox" name="roleNames" value="environment:dev" checked>/);
    assert.doesNotMatch(chosenAnswer.text, /value="ops" checked/);

    // choosing nothing takes the user out of every role, and the rule workbench offers only the roles rules can name
    assert.equal((await post(world, `/admin/users/${userId}/roles`, {})).status, 200);

    const ruleForm: Answer = await world.admin.get("/admin/roles/rules/new");
    const rules: string = ruleForm.text.split('<select id="rule-role"')[1]?.split("</select>")[0] ?? "";

    assert.doesNotMatch(rules, /<option value="administrators">/);
    assert.match(rules, /<option value="global-deployers">/);
    assert.match(rules, /<option value="ops">/);
    assert.doesNotMatch(rules, /project:fixture-project/);
    assert.doesNotMatch(rules, /environment:dev/);

    // and the person is put back in the roles for what follows
    const putBack: Answer = await post(world, `/admin/users/${userId}/roles`, { roleNames: ["global-viewers", "ops"] });

    assert.equal(putBack.status, 200);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aGroupInUseCannotBeRemovedAndAFreeOneCan(world: World): Promise<void> {
    console.log("7. a role with members, rules or mappings cannot be removed, and a role that nobody uses can");

    const withMembers: Answer = await post(world, "/admin/roles/remove", { name: "ops" });

    assert.equal(withMembers.status, 400);
    assert.match(withMembers.text, /1 user\(s\) are in &quot;ops&quot;/);

    const withRules: Answer = await post(world, "/admin/roles/remove", { name: "global-deployers" });

    assert.equal(withRules.status, 400);
    assert.match(withRules.text, /rule\(s\) name &quot;global-deployers&quot;/);

    await post(world, "/admin/roles", { name: "mapped-only" });
    await post(world, "/admin/roles/map", { providerName: "idp", providerGroup: "x", roleName: "mapped-only" });

    const withMappings: Answer = await post(world, "/admin/roles/remove", { name: "mapped-only" });

    assert.equal(withMappings.status, 400);
    assert.match(withMappings.text, /provider group\(s\) are mapped to &quot;mapped-only&quot;/);

    const userId: string = await lookUserId(world);

    assert.equal((await post(world, `/admin/users/${userId}/roles`, { roleNames: "global-viewers" })).status, 200);

    const removedAnswer: Answer = await post(world, "/admin/roles/remove", { name: "ops" });

    assert.equal(removedAnswer.status, 200);
    assert.doesNotMatch(removedAnswer.text, /<code>ops<\/code>/);
    assert.equal((await post(world, "/admin/roles/remove", { name: "ops" })).status, 400);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aConfigRepositoryGroupGivesAccessToWhatTheRepositoryHolds(world: World): Promise<void> {
    console.log("8. a person in the role of a config repository may deploy what it holds, and nothing outside it");

    const deployServer: NonNullable<AuthenticatedServer["deployServer"]> = world.server.deployServer;
    const repository: string = deployServer.liveConfiguration.repositories.all()[0]?.name ?? "";
    const role: string = `repository:${repository.toLowerCase().replace(/[^a-z0-9._]+/g, "-")}`;

    await authServersModule.createLocalUser(world.server, "builder", [role], PASSWORD);

    const browser: TestBrowser = new TestBrowser(world.server.baseUrl);

    assert.equal((await browser.login("builder", PASSWORD)).status, 303);

    const actor: Actor | null =
        await authServersModule.actorOfLogin(deployServer, browser.jar.get("yarddog_session") ?? "");
    const project: Project<Release> | undefined = deployServer.projects.all()[0];
    const environment: Environment | undefined = deployServer.environments.all()[0];

    assert.ok(project !== undefined && environment !== undefined);

    // the configuration knows which config repository each project and environment was read from
    assert.ok(project.repositoryId !== null && environment.repositoryId !== null);

    const projectTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: project.id,
        repositoryId: project.repositoryId,
    });
    const environmentTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: environment.id,
        repositoryId: environment.repositoryId,
    });
    const projectInOtherRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: project.id,
        repositoryId: "some-other-repository",
    });
    const projectWithoutRepositoryTarget: AuthorizationTarget = AuthorizationTarget.fromProject({
        id: project.id,
        repositoryId: null,
    });

    assert.equal(actor?.can("deploy", projectTarget), true);
    assert.equal(actor?.can("deploy-to", environmentTarget), true);
    assert.equal(actor?.can("deploy", projectInOtherRepositoryTarget), false);
    assert.equal(actor?.can("deploy", projectWithoutRepositoryTarget), false);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
