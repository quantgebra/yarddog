import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import * as authServersModule from "../../support/AuthServers.ts";
import type { AuthenticatedServer } from "../../support/AuthServers.ts";
import { FakeOidcProvider } from "../../support/FakeOidcProvider.ts";
import type { Answer } from "../../support/TestBrowser.ts";
import { TestBrowser } from "../../support/TestBrowser.ts";

const ROLES: string = "https://example.test/roles";
const KEY_REGEXP: RegExp = /yd_[A-Za-z0-9_-]{43}/;

// =====================================================================================================================
type World = {
    server: AuthenticatedServer;
    authentik: FakeOidcProvider;
    auth0: FakeOidcProvider;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const authentik: FakeOidcProvider = new FakeOidcProvider();
    const auth0: FakeOidcProvider = new FakeOidcProvider();

    await authentik.start();
    await auth0.start();

    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
        providers: [
            {
                name: "authentik",
                label: "Company login",
                issuer: authentik.issuer(),
                clientId: authentik.clientId,
                isInsecureHttpAllowed: true,
                logout: "standard",
            },
            {
                name: "auth0",
                label: "Auth0",
                issuer: auth0.issuer(),
                clientId: auth0.clientId,
                isInsecureHttpAllowed: true,
                claims: { groups: ROLES },
                logout: "auth0",
            },
        ],
        rules: [
            {
                role: "global-viewers",
                grants: [{ permission: "view" }],
            },
            {
                role: "ops",
                grants: [
                    { permission: "deploy" },
                    {
                        permission: "deploy-to",
                        subject: fixtureIdsModule.PROD_ENVIRONMENT_ID,
                        subjectKind: "environment",
                    },
                ],
            },
            {
                role: "admin-role",
                grants: [{ permission: "admin" }],
            },
        ],
    });
    const world: World = {
        server,
        authentik,
        auth0,
    };

    // what the providers call their groups is mapped to the roles that the rules name: ops is only authentik's, and
    // admin-role only auth0's
    const administrator: Actor = new Actor("setup", "setup", "Setup", "local", [], [new Grant("admin", null)]);
    const mappings: [string, string, string][] = [
        ["authentik", "global-viewers", "global-viewers"],
        ["authentik", "ops", "ops"],
        ["auth0", "global-viewers", "global-viewers"],
        ["auth0", "admin-role", "admin-role"],
    ];

    await server.deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
        for (const [provider, providerGroup, role] of mappings) {
            await server.deployServer.roleService?.addMapping(
                entityManager,
                {
                    providerName: provider,
                    providerGroup,
                    roleName: role,
                },
            );
        }
    });

    try {
        await pendingLoginsSurviveAHttpServerRestart(world);
        await loginPageOffersEveryWayToLogIn(world);
        await personFromAProviderLogsInWithTheirGroups(world);
        await claimsThatAreNamedDifferentlyAreFoundThroughTheSettings(world);
        await aLoginThatIsNotOneOfOursOrIsNotProvenIsRefused(world);
        await loggingOutEndsTheLoginAtProvidersThatAreSetToDoSo(world);
        await groupsAreTakenAnewAtEachLogin(world);
        await dryRunClaimInspectionVerifiesClaimsWithoutReplacingAdminSession(world);
    }
    finally {
        await server.stop();
        await authentik.stop();
        await auth0.stop();
    }

    console.log("All oidc scenarios passed.");
}

// =====================================================================================================================
// who the server takes the browser's cookie to be
async function actorOf(world: World, browser: TestBrowser): Promise<Actor | undefined> {
    const actor: Actor | null =
        await authServersModule.actorOfLogin(world.server.deployServer, browser.jar.get("yarddog_session") ?? "");

    return actor ?? undefined;
}

// =====================================================================================================================
// does what a browser does to log in through a provider, one step at a time: goes to the login address of the server,
// follows the redirect to the provider, which lets the person in, and follows its redirect back to the server. The last
// answer, the server's, is returned.
async function loginThrough(
    browser: TestBrowser,
    provider: string,
    fakeOidcProvider: FakeOidcProvider,
    nextPath: string = "/projects",
): Promise<Answer> {
    const start: Answer = await browser.get(`/auth/oidc/${provider}/login?next=${encodeURIComponent(nextPath)}`);

    assert.equal(start.status, 303);
    assert.ok(start.location?.startsWith(`${fakeOidcProvider.issuer()}/authorize?`), String(start.location));

    const askedResponse: Response = await fetch(String(start.location), { redirect: "manual" });
    const back: URL = new URL(String(askedResponse.headers.get("location")));

    assert.equal(askedResponse.status, 302);

    return browser.get(`${back.pathname}${back.search}`);
}

// =====================================================================================================================
async function loginPageOffersEveryWayToLogIn(world: World): Promise<void> {
    console.log("2. the login page has a button for each provider, and an unknown provider is not found");

    const browser: TestBrowser = new TestBrowser(world.server.baseUrl);
    const page: Answer = await browser.get("/login?next=/projects");

    // nobody has an account of this server, so there is no password to log in with
    assert.doesNotMatch(page.text, /<form method="post" action="\/login">/);
    assert.match(page.text, /href="\/auth\/oidc\/authentik\/login\?next=%2Fprojects">Sign in with Company login<\/a>/);
    assert.match(page.text, /href="\/auth\/oidc\/auth0\/login\?next=%2Fprojects">Sign in with Auth0<\/a>/);
    assert.equal((await browser.get("/auth/oidc/nobody/login")).status, 404);
    console.log("PASS\n");
}

// =====================================================================================================================
async function personFromAProviderLogsInWithTheirGroups(world: World): Promise<void> {
    console.log("3. a person logs in through a provider, and what they may do comes from their roles and the rules");

    world.authentik.nextClaims = {
        sub: "authentik-user-1",
        preferred_username: "alice",
        name: "Alice Example",
        email: "alice@example.test",
        groups: ["global-viewers", "ops"],
    };

    const browser: TestBrowser = new TestBrowser(world.server.baseUrl);
    const doneAnswer: Answer = await loginThrough(browser, "authentik", world.authentik);

    assert.equal(doneAnswer.status, 303);
    assert.equal(doneAnswer.location, "/projects");
    assert.ok(browser.jar.get("yarddog_session") !== undefined);
    assert.equal((await browser.get("/deployments")).status, 200);
    assert.match((await browser.get("/deployments")).text, /<a href="\/account">Alice Example<\/a>/);

    // the role that is mapped from this provider gave deploy in Prod; admin is not given
    const actor: Actor | undefined = await actorOf(world, browser);
    const prodTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: fixtureIdsModule.PROD_ENVIRONMENT_ID,
        repositoryId: null,
    });
    const devTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: fixtureIdsModule.DEV_ENVIRONMENT_ID,
        repositoryId: null,
    });

    assert.equal(actor?.can("deploy-to", prodTarget), true);
    assert.equal(actor?.can("deploy-to", devTarget), false);
    assert.equal(actor?.can("admin"), false);
    assert.equal(actor?.issuer, world.authentik.issuer());
    assert.equal((await browser.get("/admin/users")).status, 403);

    const account: Answer = await browser.get("/account");

    assert.match(account.text, /<dd>authentik<\/dd>/);
    assert.match(account.text, /Your password is kept by authentik/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function claimsThatAreNamedDifferentlyAreFoundThroughTheSettings(world: World): Promise<void> {
    console.log("4. a provider that keeps groups in a claim with a long name works through the claim path setting");

    world.auth0.nextClaims = {
        sub: "auth0|abc123",
        name: "Bob Builder",
        email: "bob@example.test",
        [ROLES]: ["admin-role"],
        groups: ["global-viewers"],
    };

    const browser: TestBrowser = new TestBrowser(world.server.baseUrl);

    assert.equal((await loginThrough(browser, "auth0", world.auth0, "/admin/users")).location, "/admin/users");

    // the user name falls back to the email, and only the claim that the settings name is used for the groups
    const page: Answer = await browser.get("/admin/users");

    assert.equal(page.status, 200);
    assert.match(page.text, /Bob Builder <span class="muted">bob@example\.test<\/span>/);
    assert.match(page.text, /<span class="muted">http:\/\/127\.0\.0\.1:\d+<\/span>/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function pendingLoginsSurviveAHttpServerRestart(world: World): Promise<void> {
    console.log("1. a provider login that was started before the http server restarted can be finished after it");

    world.authentik.nextClaims = {
        sub: "authentik-user-restart",
        preferred_username: "restarted",
        name: "Restarted Login",
        groups: ["global-viewers"],
    };

    const browser: TestBrowser = new TestBrowser(world.server.baseUrl);
    const start: Answer = await browser.request(
        "GET",
        "/auth/oidc/authentik/login?next=%2Fprojects",
        null,
        { connection: "close" },
    );
    const askedResponse: Response = await fetch(String(start.location), { redirect: "manual" });
    const back: URL = new URL(String(askedResponse.headers.get("location")));

    await world.server.restartHttpServer();

    const done: Answer = await browser.get(`${back.pathname}${back.search}`);

    assert.equal(done.status, 303);
    assert.equal(done.location, "/projects");
    assert.ok(browser.jar.get("yarddog_session") !== undefined);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aLoginThatIsNotOneOfOursOrIsNotProvenIsRefused(world: World): Promise<void> {
    console.log("5. a callback not started here, repeated, refused by the provider, or not proven, logs nobody in");

    world.authentik.nextClaims = {
        sub: "authentik-user-9",
        preferred_username: "mallory",
        name: "Mallory",
        groups: ["global-viewers"],
    };

    // the server logs why each of these was refused, which the output of the test does not need
    const originalConsoleError: typeof console.error = console.error;

    console.error = function ignoreExpectedFailureLogs(): void { };

    try {
        await refusals(world);
    }
    finally {
        console.error = originalConsoleError;
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function refusals(world: World): Promise<void> {
    const browser: TestBrowser = new TestBrowser(world.server.baseUrl);
    const expectRefused: (answer: Answer) => void = (answer: Answer) => {
        assert.equal(answer.status, 400);
        assert.equal(browser.jar.get("yarddog_session"), undefined);
    };

    // a callback for a login that this server never started
    expectRefused(await browser.get("/auth/oidc/authentik/callback?code=abc&state=made-up"));
    expectRefused(await browser.get("/auth/oidc/authentik/callback"));

    // the provider says the person was refused
    const startedAnswer: Answer = await browser.get("/auth/oidc/authentik/login");
    const state: string = new URL(String(startedAnswer.location)).searchParams.get("state") ?? "";

    expectRefused(await browser.get(`/auth/oidc/authentik/callback?error=access_denied&state=${state}`));

    // a login that is used cannot be replayed
    const restartedAnswer: Answer = await browser.get("/auth/oidc/authentik/login");
    const askedResponse: Response = await fetch(String(restartedAnswer.location), { redirect: "manual" });
    const back: URL = new URL(String(askedResponse.headers.get("location")));

    assert.equal((await new TestBrowser(world.server.baseUrl).get(`${back.pathname}${back.search}`)).status, 303);

    const replay: TestBrowser = new TestBrowser(world.server.baseUrl);

    assert.equal((await replay.get(`${back.pathname}${back.search}`)).status, 400);

    // the state of one provider is no good at another
    const firstAnswer: Answer = await new TestBrowser(world.server.baseUrl).get("/auth/oidc/authentik/login");
    const otherState: string = new URL(String(firstAnswer.location)).searchParams.get("state") ?? "";

    expectRefused(await browser.get(`/auth/oidc/auth0/callback?code=abc&state=${otherState}`));

    // a token that was made for another application is not accepted
    world.authentik.audience = "some-other-application";

    const wrongAudience: TestBrowser = new TestBrowser(world.server.baseUrl);
    const failedAnswer: Answer = await loginThrough(wrongAudience, "authentik", world.authentik);

    world.authentik.audience = null;
    assert.equal(failedAnswer.status, 400);
    assert.equal(wrongAudience.jar.get("yarddog_session"), undefined);
    assert.doesNotMatch(failedAnswer.text, /audience/i);

    // a token that the provider's keys did not sign is not accepted, though it came from the provider's token endpoint
    world.authentik.isSignedByForger = true;

    const forgedTestBrowser: TestBrowser = new TestBrowser(world.server.baseUrl);
    const unprovenAnswer: Answer = await loginThrough(forgedTestBrowser, "authentik", world.authentik);

    world.authentik.isSignedByForger = false;
    assert.equal(unprovenAnswer.status, 400);
    assert.equal(forgedTestBrowser.jar.get("yarddog_session"), undefined);
}

// =====================================================================================================================
async function loggingOutEndsTheLoginAtProvidersThatAreSetToDoSo(world: World): Promise<void> {
    console.log("6. logging out ends the login here, and at the provider in the way its settings say");

    world.authentik.nextClaims = {
        sub: "authentik-user-1",
        preferred_username: "alice",
        name: "Alice Example",
        groups: ["global-viewers"],
    };
    world.auth0.nextClaims = {
        sub: "auth0|abc123",
        name: "Bob Builder",
        email: "bob@example.test",
        [ROLES]: ["admin-role"],
    };

    const standard: TestBrowser = new TestBrowser(world.server.baseUrl);

    await loginThrough(standard, "authentik", world.authentik);

    const standardOut: Answer = await standard.post("/logout", { _csrf: await standard.csrfToken("/deployments") });
    const standardTarget: URL = new URL(String(standardOut.location));

    assert.equal(standardOut.status, 303);
    assert.equal(standardTarget.origin + standardTarget.pathname, `${world.authentik.issuer()}/logout`);
    assert.equal(standardTarget.searchParams.get("client_id"), world.authentik.clientId);
    assert.equal(standardTarget.searchParams.get("post_logout_redirect_uri"), `${world.server.baseUrl}/login`);
    assert.equal((await standard.get("/deployments")).status, 303);

    const auth0: TestBrowser = new TestBrowser(world.server.baseUrl);

    await loginThrough(auth0, "auth0", world.auth0);

    const auth0Out: Answer = await auth0.post("/logout", { _csrf: await auth0.csrfToken("/deployments") });
    const auth0Target: URL = new URL(String(auth0Out.location));

    assert.equal(auth0Target.origin + auth0Target.pathname, `${world.auth0.issuer()}/v2/logout`);
    assert.equal(auth0Target.searchParams.get("returnTo"), `${world.server.baseUrl}/login`);
    assert.equal((await auth0.get("/deployments")).status, 303);
    console.log("PASS\n");
}

// =====================================================================================================================
async function groupsAreTakenAnewAtEachLogin(world: World): Promise<void> {
    console.log("7. groups that a provider sends are taken at each login, so a person who lost one loses what it gave");

    world.authentik.nextClaims = {
        sub: "authentik-user-2",
        preferred_username: "carol",
        name: "Carol",
        groups: ["global-viewers", "ops"],
    };

    const firstTestBrowser: TestBrowser = new TestBrowser(world.server.baseUrl);

    await loginThrough(firstTestBrowser, "authentik", world.authentik);

    const actorBefore: Actor | undefined = await actorOf(world, firstTestBrowser);
    const prodTarget: AuthorizationTarget = AuthorizationTarget.fromEnvironment({
        id: fixtureIdsModule.PROD_ENVIRONMENT_ID,
        repositoryId: null,
    });

    assert.equal(actorBefore?.can("deploy-to", prodTarget), true);

    // a personal api key made by an OIDC user acts with the mapped roles of their latest login, without any direct
    // role assignments
    const createdKeyAnswer: Answer = await firstTestBrowser.post(
        "/account/keys",
        {
            _csrf: await firstTestBrowser.csrfToken("/account/keys"),
            name: "carol-workstation",
            expiresInDays: "30",
        },
    );
    const carolKey: string = KEY_REGEXP.exec(createdKeyAnswer.text)?.[0] ?? "";
    const script: TestBrowser = new TestBrowser(world.server.baseUrl);

    assert.equal(createdKeyAnswer.status, 200);
    assert.match(carolKey, /^yd_/);
    assert.equal(
        (await script.request("GET", "/api/skills", null, { authorization: `Bearer ${carolKey}` })).status,
        200,
    );
    assert.equal(
        (await script.request("GET", "/api/projects", null, { authorization: `Bearer ${carolKey}` })).status,
        200,
    );

    // carol is taken out of the group at the provider, and logs in again: a person in no role at all is let in but
    // sees nothing, and her personal api key immediately loses access too
    world.authentik.nextClaims = {
        sub: "authentik-user-2",
        preferred_username: "carol",
        name: "Carol",
        groups: [],
    };

    const secondTestBrowser: TestBrowser = new TestBrowser(world.server.baseUrl);

    await loginThrough(secondTestBrowser, "authentik", world.authentik);

    const actorAfter: Actor | undefined = await actorOf(world, secondTestBrowser);

    assert.equal(actorAfter?.userId, actorBefore?.userId);
    assert.equal(actorAfter?.can("view"), false);
    assert.equal((await secondTestBrowser.get("/deployments")).status, 403);
    assert.equal(
        (await script.request("GET", "/api/skills", null, { authorization: `Bearer ${carolKey}` })).status,
        403,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function dryRunClaimInspectionVerifiesClaimsWithoutReplacingAdminSession(world: World): Promise<void> {
    console.log("8. dry-run claim inspection reuses the registered callback, records seen groups, and keeps the admin session");

    // log in an administrator via auth0
    world.auth0.nextClaims = {
        sub: "auth0|inspector-admin",
        name: "Admin Inspector",
        email: "inspector@example.test",
        [ROLES]: ["admin-role"],
    };

    const adminBrowser: TestBrowser = new TestBrowser(world.server.baseUrl);

    await loginThrough(adminBrowser, "auth0", world.auth0);

    const originalSessionToken: string | undefined = adminBrowser.jar.get("yarddog_session");

    assert.ok(originalSessionToken !== undefined);

    // non-administrators cannot initiate dry-run claim inspection
    world.authentik.nextClaims = {
        sub: "authentik-viewer-only",
        preferred_username: "plainviewer",
        name: "Plain Viewer",
        groups: ["global-viewers"],
    };

    const viewerBrowser: TestBrowser = new TestBrowser(world.server.baseUrl);

    await loginThrough(viewerBrowser, "authentik", world.authentik);
    assert.equal((await viewerBrowser.get("/auth/oidc/authentik/inspect")).status, 403);

    // administrator starts dry-run claim inspection against authentik using a brand-new group
    world.authentik.nextClaims = {
        sub: "authentik-dry-run-subject",
        preferred_username: "dryrunuser",
        name: "Dry Run User",
        email: "dryrun@example.test",
        groups: ["ops", "brand-new-idp-group"],
    };

    const inspectStart: Answer = await adminBrowser.get("/auth/oidc/authentik/inspect");

    assert.equal(inspectStart.status, 303);

    const authorizeUrl: URL = new URL(String(inspectStart.location));

    // it uses the exact same registered callback URI so IdPs require no second redirect URI
    assert.equal(authorizeUrl.searchParams.get("redirect_uri"), `${world.server.baseUrl}/auth/oidc/authentik/callback`);

    const idpResponse: Response = await fetch(String(inspectStart.location), { redirect: "manual" });
    const callbackUrl: URL = new URL(String(idpResponse.headers.get("location")));
    const inspectionPage: Answer = await adminBrowser.get(`${callbackUrl.pathname}${callbackUrl.search}`);

    assert.equal(inspectionPage.status, 200);
    assert.match(inspectionPage.text, /OIDC claim inspection/);
    assert.match(inspectionPage.text, /authentik-dry-run-subject/);
    assert.match(inspectionPage.text, /brand-new-idp-group/);
    assert.equal(adminBrowser.jar.get("yarddog_session"), originalSessionToken);
    assert.equal((await actorOf(world, adminBrowser))?.displayName, "Admin Inspector");

    // the newly observed group is immediately listed in the Seen OIDC Groups inbox on /admin/roles
    const rolesPage: Answer = await adminBrowser.get("/admin/roles");

    assert.equal(rolesPage.status, 200);
    assert.match(rolesPage.text, /<code>brand-new-idp-group<\/code>/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
