import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import type { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import type { EntityManager } from "@mikro-orm/core";
import { GrantRuleRecord } from "@quantgebra/yarddog-server/permissions/GrantRuleRecord.ts";
import type { GrantRuleJsonType } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { FakeOidcProvider } from "@quantgebra/yarddog-server/tests/support/FakeOidcProvider.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// the providers of the server as its database keeps them
async function providersOf(deployServer: DeployServer): Promise<OidcProviderSettings[]> {
    const records: OidcProviderRecord[] = await deployServer.entityManager.transactional(
        (entityManager: EntityManager) => OidcProviderRecord.listAll(entityManager),
    );
    const result: OidcProviderSettings[] = records.map((record) => record.toSettings());

    return result;
}

// =====================================================================================================================
// the rules of the server as its database keeps them
async function rulesOf(deployServer: DeployServer): Promise<GrantRuleJsonType[]> {
    const result: GrantRuleJsonType[] = await deployServer.entityManager.transactional(
        (entityManager: EntityManager) => GrantRuleRecord.listRules(entityManager),
    );

    return result;
}

// =====================================================================================================================
// the world of the scenarios: a server with accounts of its own, an administrator, someone who may only look, and a
// provider that is made up to be tried
type World = {
    server: AuthenticatedServer;
    admin: TestBrowser;
    viewer: TestBrowser;
    fakeOidcProvider: FakeOidcProvider;
};

// =====================================================================================================================
// the record that the server keeps of a provider, with its secret, null when there is none
async function storedProviderOf(world: World, name: string): Promise<OidcProviderRecord | null> {
    const result: OidcProviderRecord | null = await world.server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => OidcProviderRecord.findByName(entityManager, name),
    );

    return result;
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const fakeOidcProvider: FakeOidcProvider = new FakeOidcProvider();

    await fakeOidcProvider.start();

    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {},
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
            fakeOidcProvider: fakeOidcProvider,
        };

        await onlyAdministratorsSeeAndChangeTheSettings(world);
        await aProviderIsAddedTriedChangedAndRemovedFromThePagesAndTheLoginPageFollows(world);
        await rulesAreAddedAndRemovedFromThePage(world);
    }
    finally {
        await server.stop();
        await fakeOidcProvider.stop();
    }

    console.log("All auth settings page scenarios passed.");
}

// =====================================================================================================================
async function onlyAdministratorsSeeAndChangeTheSettings(world: World): Promise<void> {
    console.log("1. only administrators see the settings, which are in the menu and show the address of the server");

    const page: Answer = await world.admin.get("/admin/auth");

    assert.equal(page.status, 200);
    assert.match(page.text, /<h1>Authentication<\/h1>/);
    assert.match(page.text, /<a class="current" href="\/admin\/auth">Authentication<\/a>/);
    assert.ok(page.text.includes(world.server.baseUrl));
    assert.match(page.text, /No provider\. People log in with accounts of this server\./);
    assert.match(page.text, /<code>administrators<\/code>/);

    // the others are told that it is not for them, and cannot change anything either
    const token: string = await world.viewer.csrfToken("/account");

    assert.equal((await world.viewer.get("/admin/auth")).status, 403);
    assert.equal((await world.viewer.get("/admin/auth/providers/new")).status, 403);
    const rules: GrantRuleJsonType[] = await rulesOf(world.server.deployServer);

    assert.equal(
        (await world.viewer.post("/admin/auth/rules", {
            _csrf: token,
            roleName: "global-viewers",
            permission: "admin",
        })).status,
        403,
    );

    // an administrator's change needs the secret of the login too
    assert.equal(
        (await world.admin.post("/admin/auth/rules", {
            _csrf: "wrong",
            roleName: "global-viewers",
            permission: "admin",
        })).status,
        403,
    );
    assert.deepEqual(await rulesOf(world.server.deployServer), rules);
    assert.doesNotMatch((await world.viewer.get("/account")).text, /href="\/admin\/auth"/);

    // somebody who is not logged in is sent to log in
    const stranger: Answer = await new TestBrowser(world.server.baseUrl).get("/admin/auth");

    assert.equal(stranger.status, 303);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aProviderIsAddedTriedChangedAndRemovedFromThePagesAndTheLoginPageFollows(world: World): Promise<void> {
    console.log("2. a provider is added, tried, changed and removed from the pages, and the login page follows");

    const token: string = await world.admin.csrfToken("/admin/auth");
    const form: Answer = await world.admin.get("/admin/auth/providers/new");

    assert.equal(form.status, 200);
    assert.match(form.text, /<h1>Add an OIDC provider<\/h1>/);
    assert.match(form.text, /name="scopes" value="openid profile email"/);
    assert.match(form.text, /name="secret" type="password" value=""/);
    assert.doesNotMatch((await new TestBrowser(world.server.baseUrl).get("/login")).text, /Fake login/);

    const addedAnswer: Answer = await world.admin.post("/admin/auth/providers", {
        _csrf: token,
        name: "fake",
        label: "Fake login",
        issuer: world.fakeOidcProvider.issuer(),
        clientId: world.fakeOidcProvider.clientId,
        secret: world.fakeOidcProvider.clientSecret,
        scopes: "",
        logout: "none",
        isInsecureHttpAllowed: "on",
    });

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /The provider &quot;fake&quot; was saved\./);
    assert.match(addedAnswer.text, /<span class="badge success">there<\/span>/);
    assert.equal(addedAnswer.text.includes(world.fakeOidcProvider.clientSecret), false);

    // the login page has its button at once, and the secret is kept with the provider in the database
    const login: Answer = await new TestBrowser(world.server.baseUrl).get("/login");

    assert.match(login.text, /Fake login/);
    assert.equal((await storedProviderOf(world, "fake"))?.clientSecret, world.fakeOidcProvider.clientSecret);

    // it is tried: the provider answers
    const triedAnswer: Answer = await world.admin.post("/admin/auth/providers/fake/check", { _csrf: token });

    assert.equal(triedAnswer.status, 200);
    assert.match(triedAnswer.text, /<p class="notice">Fake login answered at /);

    // its form shows what was entered, never the secret, and changing it without a secret keeps the one that is there
    const edit: Answer = await world.admin.get("/admin/auth/providers/fake/edit");

    assert.match(edit.text, /<h1>OIDC provider fake<\/h1>/);
    assert.match(edit.text, /name="label" value="Fake login"/);
    assert.match(edit.text, /\(there is one\)/);
    assert.equal(edit.text.includes(world.fakeOidcProvider.clientSecret), false);

    const changedAnswer: Answer = await world.admin.post("/admin/auth/providers/fake", {
        _csrf: token,
        label: "Renamed login",
        issuer: world.fakeOidcProvider.issuer(),
        clientId: world.fakeOidcProvider.clientId,
        secret: "",
        scopes: "openid email",
        logout: "none",
        isInsecureHttpAllowed: "on",
    });

    assert.equal(changedAnswer.status, 200);
    assert.match((await new TestBrowser(world.server.baseUrl).get("/login")).text, /Renamed login/);
    assert.equal((await world.admin.post("/admin/auth/providers/fake/check", { _csrf: token })).status, 200);

    // a form that is refused is shown again with what was entered, and not the secret
    const refusedAnswer: Answer = await world.admin.post("/admin/auth/providers", {
        _csrf: token,
        name: "broken",
        label: "Broken",
        issuer: "not a url",
        clientId: "x",
        secret: "never-echoed-secret",
    });

    assert.equal(refusedAnswer.status, 400);
    assert.match(refusedAnswer.text, /<p class="error">Invalid provider: issuer/);
    assert.match(refusedAnswer.text, /name="label" value="Broken"/);
    assert.equal(refusedAnswer.text.includes("never-echoed-secret"), false);
    assert.equal((await world.admin.get("/admin/auth/providers/nobody/edit")).status, 404);

    // one that cannot be reached says why when tried
    await world.admin.post("/admin/auth/providers", {
        _csrf: token,
        name: "unreachable",
        label: "Unreachable",
        issuer: "http://127.0.0.1:9/",
        clientId: "x",
        secret: "s",
        isInsecureHttpAllowed: "on",
    });

    const failedAnswer: Answer = await world.admin.post("/admin/auth/providers/unreachable/check", { _csrf: token });

    assert.equal(failedAnswer.status, 400);
    assert.match(failedAnswer.text, /<p class="error">The provider could not be used: /);

    // both are removed, and the login page has no button for them any more
    await world.admin.post("/admin/auth/providers/unreachable/delete", { _csrf: token });

    const removedAnswer: Answer = await world.admin.post("/admin/auth/providers/fake/delete", { _csrf: token });

    assert.match(removedAnswer.text, /The provider &quot;fake&quot; was removed\./);
    assert.doesNotMatch((await new TestBrowser(world.server.baseUrl).get("/login")).text, /Renamed login/);
    assert.equal((await providersOf(world.server.deployServer)).length, 0);

    // and the secret went with it
    assert.equal(await storedProviderOf(world, "fake"), null);

    console.log("PASS\n");
}

// =====================================================================================================================
async function rulesAreAddedAndRemovedFromThePage(world: World): Promise<void> {
    console.log("3. rules are added and removed from the page, and a rule for a role that is not there is refused");

    const token: string = await world.admin.csrfToken("/admin/auth");

    await world.admin.post("/admin/roles", { _csrf: token, name: "prod-deployers", provider: "", description: "" });

    const addedAnswer: Answer = await world.admin.post("/admin/auth/rules", {
        _csrf: token,
        roleName: "prod-deployers",
        permission: "deploy-to",
        subjectKindAndId: `environment:${fixtureIdsModule.PROD_ENVIRONMENT_ID}`,
    });

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /The rule was added\./);
    assert.match(addedAnswer.text, /<code>prod-deployers<\/code>/);
    assert.match(addedAnswer.text, /deploy-to on Prod/);

    const refusedAnswer: Answer = await world.admin.post("/admin/auth/rules", {
        _csrf: token,
        roleName: "x",
        permission: "view",
    });

    assert.equal(refusedAnswer.status, 400);
    assert.match(refusedAnswer.text, /There is no role named &quot;x&quot;/);

    const rules: GrantRuleJsonType[] = await world.server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => GrantRuleRecord.listRules(entityManager),
    );
    const index: number = rules.findIndex((rule) => rule.role === "prod-deployers");
    const removedAnswer: Answer = await world.admin.post(`/admin/auth/rules/${index}/delete`, { _csrf: token });

    assert.match(removedAnswer.text, /The rule was removed\./);
    assert.doesNotMatch(removedAnswer.text, /<code>prod-deployers<\/code>/);
    assert.equal((await world.admin.post("/admin/auth/rules/99/delete", { _csrf: token })).status, 404);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
