import { test, vi } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { ApiKeyRecord } from "@quantgebra/barnowl-auth/apikey/ApiKeyRecord.js";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer, JsonAnswer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";
const KEY_REGEXP: RegExp = /yd_[A-Za-z0-9_-]{43}/;
// an administrator who reads what the pages do not show, such as the keys of everyone
const ADMINISTRATOR: Actor = new Actor("test-admin", "admin", "Administrator", "local", [], [new Grant("admin", null)]);

// =====================================================================================================================
// the world of the scenarios: a server with accounts of its own, an administrator, someone who may only look, and a
// browser with no login at all, which is what a script is
type World = {
    server: AuthenticatedServer;
    admin: TestBrowser;
    viewer: TestBrowser;
    script: TestBrowser;
    adminToken: string;
    viewerToken: string;
    serviceAccountId: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    // the fixture package repository logs in with a credential of its own, which a release cannot be made without
    const credentials: string = await fs.mkdtemp(path.join(os.tmpdir(), "apikey-credentials-"));

    await fs.writeFile(path.join(credentials, "fixture-token.json"), JSON.stringify({ value: "test-token" }));
    await fs.writeFile(
        path.join(credentials, "artifacts.json"),
        JSON.stringify({
            userName: "user",
            password: "password",
        }),
    );

    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {},
        "127.0.0.1",
        null,
        null,
        credentials,
    );

    try {
        // the fixture package repository lists versions without asking anyone
        const repository: PackageRepository | undefined = server.deployServer.packageRepositories.all()[0];

        if (repository === undefined) {
            throw new Error("the fixture configuration lacks a package repository");
        }

        repository.packageVersions = async (): Promise<string[]> => ["1.0.0", "1.1.0", "2.0.0"];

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
            script: new TestBrowser(server.baseUrl),
            adminToken: await admin.csrfToken("/account"),
            viewerToken: await viewer.csrfToken("/account"),
            serviceAccountId: "",
        };

        await anAdministratorMakesAServiceAccountThatCannotLogIn(world);
        const secret: string = await keysAreMadeShownOnceAndOnlyTheirHashIsKept(world);

        await aKeyGetsIntoTheApiAsItsUserAndNowhereElse(world, secret);
        await whatAKeyMayDoFollowsTheGroupsOfItsUser(world, secret);
        await aReadOnlyKeyCapsItsOwnerToViewOnly(world);
        await peopleMakeAndRevokeTheirOwnKeys(world, secret);
        await aKeyStopsWorkingWhenRevokedDisabledOrExpired(world, secret);
    }
    finally {
        vi.useRealTimers();
        await server.stop();
        await fs.rm(credentials, {
            recursive: true,
            force: true,
        });
    }

    console.log("All api key scenarios passed.");
}

// =====================================================================================================================
// posts a form as the administrator, with the token that makes it theirs
async function post(world: World, address: string, fields: Record<string, string | string[]>): Promise<Answer> {
    return world.admin.post(address, {
        _csrf: world.adminToken,
        ...fields,
    });
}

// =====================================================================================================================
// a call of the api as a script makes it: with the key and nothing else
async function callWithKey(world: World, method: string, address: string, key: string): Promise<Answer> {
    return world.script.request(method, address, null, { authorization: `Bearer ${key}` });
}

// =====================================================================================================================
// the roles that the user has, as the administrator gives them
async function putInGroups(world: World, userId: string, roles: string[]): Promise<void> {
    assert.equal((await post(world, `/admin/users/${userId}/roles`, { roleNames: roles })).status, 200);
}

// =====================================================================================================================
// the keys that exist, as an administrator sees them
async function allKeys(world: World): Promise<ApiKeyRecord[]> {
    const result: ApiKeyRecord[] = await world.server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => ApiKeyRecord.listAll(entityManager),
    );

    return result;
}

// =====================================================================================================================
async function anAdministratorMakesAServiceAccountThatCannotLogIn(world: World): Promise<void> {
    console.log("1. an administrator makes a service account, which has no password and cannot log in");

    const madeAnswer: Answer = await post(
        world,
        "/account/keys/service-accounts",
        {
            username: "ci",
            displayName: "The CI",
            roleNames: ["global-viewers"],
        },
    );

    assert.equal(madeAnswer.status, 200);

    // the Users page lists it as a service account, with nothing to do with passwords
    const users: Answer = await world.admin.get("/admin/users");
    const row: string = users.text.split("The CI")[1]?.split("</tr>")[0] ?? "";

    assert.match(row, /service account/);
    assert.match(row, /nothing: only api keys/);
    assert.doesNotMatch(row, /New password link/);
    assert.doesNotMatch(row, /waiting for the password/);

    const actor: Actor = ADMINISTRATOR;
    const listedUsers: UserRecord[] = await world.server.deployServer.entityManager.transactional(
        (entityManager: EntityManager) => UserRecord.listAll(entityManager),
    );
    const id: string = listedUsers.find((user) => user.issuer === "service" && user.username === "ci")?.id ?? "";

    world.serviceAccountId = id;
    assert.match(id, /^[0-9a-f-]{36}$/);

    // it cannot log in, whatever is tried, and no link to choose a password can be made for it
    assert.equal((await new TestBrowser(world.server.baseUrl).login("ci", PASSWORD)).status, 401);
    assert.equal((await post(world, `/admin/users/${id}/reset`, {})).status, 400);

    // the name is its own, and bad names and unknown roles are refused
    const answerTwice: Answer = await post(world, "/account/keys/service-accounts", { username: "ci" });
    const badAnswer: Answer = await post(world, "/account/keys/service-accounts", { username: "Not Ok" });
    const noGroup: Answer = await post(
        world,
        "/account/keys/service-accounts",
        {
            username: "x1",
            roleNames: ["nope"],
        },
    );

    assert.equal(answerTwice.status, 400);
    assert.match(answerTwice.text, /There is already a service account named &quot;ci&quot;/);
    assert.equal(badAnswer.status, 400);
    assert.match(badAnswer.text, /A user name is 2 to 254 characters/);
    assert.equal(noGroup.status, 400);
    assert.match(noGroup.text, /There is no role named &quot;nope&quot;/);

    // a person with the same user name is not the same account
    await authServersModule.createLocalUser(world.server, "ci", ["global-viewers"], PASSWORD);
    assert.equal((await new TestBrowser(world.server.baseUrl).login("ci", PASSWORD)).status, 303);

    // only administrators make them: the server refuses anyone else before the page
    const refusedAnswer: Answer = await world.viewer.post(
        "/account/keys/service-accounts",
        {
            _csrf: world.viewerToken,
            username: "sneaky",
        },
    );

    assert.equal(refusedAnswer.status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function keysAreMadeShownOnceAndOnlyTheirHashIsKept(world: World): Promise<string> {
    console.log("2. a key is shown when it is made, never again, and only a hash of it is kept");

    const madeAnswer: Answer = await post(
        world,
        "/account/keys",
        {
            name: "ci-main",
            userId: world.serviceAccountId,
            expiresInDays: "",
        },
    );
    const result: string = KEY_REGEXP.exec(madeAnswer.text)?.[0] ?? "";

    assert.equal(madeAnswer.status, 200);
    assert.match(madeAnswer.text, /The key "ci-main" was made/);
    assert.match(result, /^yd_/);

    // the list has the start of it, and not the whole
    const answerAgain: Answer = await world.admin.get("/account/keys");

    assert.equal(answerAgain.text.includes(result), false);
    assert.ok(answerAgain.text.includes(`${result.slice(0, 8)}…`));
    assert.match(answerAgain.text, /ci-main/);
    assert.match(answerAgain.text, /The CI/);

    // what is kept is a hash: the secret is not in the record, and not found by itself either
    const keys: ApiKeyRecord[] = await allKeys(world);

    assert.equal(keys.length, 1);
    assert.equal(JSON.stringify(keys).includes(result), false);
    assert.equal(keys[0]?.prefix, result.slice(0, 8));

    // names and days that make no sense are refused, and nothing is made
    const noName: Answer = await post(world, "/account/keys", { name: "  ", userId: world.serviceAccountId });
    const days: string[] = ["0", "3651", "1.5", "abc"];

    assert.equal(noName.status, 400);
    assert.match(noName.text, /A key needs a name/);

    for (const value of days) {
        const refusedAnswer: Answer = await post(
            world,
            "/account/keys",
            {
                name: "bad-days",
                userId: world.serviceAccountId,
                expiresInDays: value,
            },
        );

        assert.equal(refusedAnswer.status, 400);
        assert.match(refusedAnswer.text, /A key lasts 1 to 3650 days/);
    }

    assert.equal((await allKeys(world)).length, 1);
    console.log("PASS\n");

    return result;
}

// =====================================================================================================================
async function aKeyGetsIntoTheApiAsItsUserAndNowhereElse(world: World, secret: string): Promise<void> {
    console.log("3. a key gets into the api as its user, and not into the pages, and a wrong one gets nowhere");

    const projects: Answer = await callWithKey(world, "GET", "/api/projects", secret);

    assert.equal(projects.status, 200);

    // without a key, or with one that is wrong or not even a key, the api answers that nobody is there
    assert.equal((await world.script.get("/api/projects")).status, 401);
    assert.equal((await callWithKey(world, "GET", "/api/projects", `${secret}x`)).status, 401);
    assert.equal((await callWithKey(world, "GET", "/api/projects", "yd_not-a-key")).status, 401);
    assert.equal((await callWithKey(world, "GET", "/api/projects", "not-a-key")).status, 401);

    // a key is no login: the pages, where keys are made, send it to log in, and the key is not taken for a cookie
    const page: Answer = await callWithKey(world, "GET", "/account/keys", secret);
    const deployments: Answer = await callWithKey(world, "GET", "/deployments", secret);
    const makeOne: Answer = await world.script.request(
        "POST",
        "/account/keys",
        { name: "from-a-key" },
        { authorization: `Bearer ${secret}` },
    );

    assert.equal(page.status, 303);
    assert.match(page.location ?? "", /^\/login/);
    assert.equal(deployments.status, 303);
    assert.equal(makeOne.status, 303);
    assert.equal((await allKeys(world)).length, 1);
    console.log("PASS\n");
}

// =====================================================================================================================
async function whatAKeyMayDoFollowsTheGroupsOfItsUser(world: World, secret: string): Promise<void> {
    console.log("4. what a key may do is what the roles of its user allow, worked out each time");

    const body: Record<string, unknown> = {
        projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
        version: "from-ci-1",
        packageVersions: { app: "1.1.0" },
    };
    const send: () => Promise<JsonAnswer> = async () => world.script.json(
        "POST",
        "/api/releases",
        body,
        { authorization: `Bearer ${secret}` },
    );

    // the service account only looks, so it can read and cannot make a release
    const refusedJsonAnswer: JsonAnswer = await send();

    assert.equal(refusedJsonAnswer.status, 403);
    assert.equal((refusedJsonAnswer.body as { error: string }).error, "forbidden");

    // an administrator gives it the role that deploys, and the very same key may make one, as the service account
    await putInGroups(world, world.serviceAccountId, ["global-viewers", "global-deployers"]);

    const madeJsonAnswer: JsonAnswer = await send();
    const release: { createdBy: { name: string } } = madeJsonAnswer.body as { createdBy: { name: string } };

    assert.equal(madeJsonAnswer.status, 201, JSON.stringify(madeJsonAnswer.body));
    assert.equal(release.createdBy.name, "The CI");

    // and takes it away again
    await putInGroups(world, world.serviceAccountId, ["global-viewers"]);
    assert.equal((await send()).status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aReadOnlyKeyCapsItsOwnerToViewOnly(world: World): Promise<void> {
    console.log("4b. a key minted with the read-only ceiling can view resources and skills, even for an administrator, and cannot mutate");

    const formPage: Answer = await world.admin.get("/account/keys/new");

    assert.equal(formPage.status, 200);
    assert.match(formPage.text, /<h1>Create an API key<\/h1>/);
    assert.match(formPage.text, /value="readonly"/);

    const createdAnswer: Answer = await post(
        world,
        "/account/keys",
        {
            name: "admin-mcp-readonly",
            ceiling: "readonly",
            expiresInDays: "30",
        },
    );
    const readOnlySecret: string = KEY_REGEXP.exec(createdAnswer.text)?.[0] ?? "";

    assert.equal(createdAnswer.status, 200);
    assert.match(readOnlySecret, /^yd_/);
    assert.match(createdAnswer.text, /view-only ceiling/);

    // the administrator normally has full admin/deploy power, yet this capped key can read projects & skills and is
    // refused when attempting to create a release
    assert.equal((await callWithKey(world, "GET", "/api/projects", readOnlySecret)).status, 200);
    assert.equal((await callWithKey(world, "GET", "/api/skills", readOnlySecret)).status, 200);

    const refusedMutation: JsonAnswer = await world.script.json(
        "POST",
        "/api/releases",
        {
            projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
            version: "blocked-by-ceiling",
            packageVersions: { app: "1.1.0" },
        },
        { authorization: `Bearer ${readOnlySecret}` },
    );

    assert.equal(refusedMutation.status, 403);
    assert.equal((refusedMutation.body as { error: string }).error, "forbidden");

    const storedReadOnlyKey: ApiKeyRecord | undefined = (await allKeys(world)).find(
        (key) => key.name === "admin-mcp-readonly",
    );

    assert.equal(storedReadOnlyKey?.isReadOnly, true);
    assert.equal((await post(world, `/account/keys/${storedReadOnlyKey?.id}/revoke`, {})).status, 200);
    console.log("PASS\n");
}

// =====================================================================================================================
async function peopleMakeAndRevokeTheirOwnKeys(world: World, secret: string): Promise<void> {
    console.log("5. a person finds, makes and revokes their own keys, and cannot touch the keys of others");

    // everyone finds their keys in the Account navigation; only administrators see service account creation controls
    const viewerPage: Answer = await world.viewer.get("/account/keys");
    const adminPage: Answer = await world.admin.get("/account/keys");

    assert.match(viewerPage.text, /<a class="current" href="\/account\/keys">API keys<\/a>/);
    assert.doesNotMatch(viewerPage.text, /href="\/admin\/users\/service-accounts\/new"/);
    assert.match(adminPage.text, /href="\/admin\/users\/service-accounts\/new"/);

    const ownAnswer: Answer = await world.viewer.post(
        "/account/keys",
        {
            _csrf: world.viewerToken,
            name: "my-laptop",
            expiresInDays: "30",
        },
    );
    const ownSecret: string = KEY_REGEXP.exec(ownAnswer.text)?.[0] ?? "";

    assert.equal(ownAnswer.status, 200);
    assert.match(ownSecret, /^yd_/);
    assert.equal((await callWithKey(world, "GET", "/api/projects", ownSecret)).status, 200);

    // the person sees their own keys and none of the others, which administrators see
    const list: Answer = await world.viewer.get("/account/keys");

    assert.match(list.text, /my-laptop/);
    assert.doesNotMatch(list.text, /<td>ci-main<\/td>/);
    assert.doesNotMatch(list.text, /Every key/);
    assert.doesNotMatch(list.text, /Make a service account/);
    assert.match((await world.admin.get("/account/keys")).text, /Every key/);

    // making a key for a service account, or revoking someone else's, is for administrators
    const otherAnswer: Answer = await world.viewer.post(
        "/account/keys",
        {
            _csrf: world.viewerToken,
            name: "for-ci",
            userId: world.serviceAccountId,
        },
    );
    const keys: ApiKeyRecord[] = await allKeys(world);
    const ciKey: ApiKeyRecord | undefined = keys.find((key) => key.name === "ci-main");
    const mine: ApiKeyRecord | undefined = keys.find((key) => key.name === "my-laptop");
    const revokeOthers: Answer = await world.viewer.post(
        `/account/keys/${ciKey?.id}/revoke`,
        { _csrf: world.viewerToken },
    );

    assert.equal(otherAnswer.status, 400);
    assert.match(otherAnswer.text, /Only administrators may do this/);
    assert.equal(revokeOthers.status, 400);
    assert.equal((await callWithKey(world, "GET", "/api/projects", secret)).status, 200);

    // nobody makes a key that acts as another person, not even an administrator: only as a service account
    const asPerson: Answer = await world.admin.post(
        "/account/keys",
        {
            _csrf: world.adminToken,
            name: "as-look",
            userId: mine?.userId ?? "",
        },
    );

    assert.equal(asPerson.status, 400);
    assert.match(asPerson.text, /A key is made for yourself, or for a service account/);
    assert.equal((await allKeys(world)).length, 2);
    assert.equal(keys.length, 2);
    assert.notEqual(mine?.expiresAt, null);

    // revoking one's own takes effect at once, and an unknown key is not found
    const revokedAnswer: Answer = await world.viewer.post(
        `/account/keys/${mine?.id}/revoke`,
        { _csrf: world.viewerToken },
    );
    const unknownAnswer: Answer = await world.viewer.post(
        "/account/keys/no-such-key/revoke",
        { _csrf: world.viewerToken },
    );

    assert.equal(revokedAnswer.status, 200);
    assert.equal((await callWithKey(world, "GET", "/api/projects", ownSecret)).status, 401);
    assert.equal(unknownAnswer.status, 400);
    assert.match(unknownAnswer.text, /There is no such key/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aKeyStopsWorkingWhenRevokedDisabledOrExpired(world: World, secret: string): Promise<void> {
    console.log("6. a key stops working when it is revoked, when its user is disabled, and when it has run out");

    // disabling the user stops every key of theirs, and enabling it again brings them back
    assert.equal((await post(world, `/admin/users/${world.serviceAccountId}/disable`, {})).status, 200);
    assert.equal((await callWithKey(world, "GET", "/api/projects", secret)).status, 401);
    assert.equal((await post(world, `/admin/users/${world.serviceAccountId}/enable`, {})).status, 200);
    assert.equal((await callWithKey(world, "GET", "/api/projects", secret)).status, 200);

    // a key that is made to last a day works for that day and not after it
    const mortal: Answer = await post(
        world,
        "/account/keys",
        {
            name: "one-day",
            userId: world.serviceAccountId,
            expiresInDays: "1",
        },
    );
    const mortalSecret: string = KEY_REGEXP.exec(mortal.text)?.[0] ?? "";

    assert.equal((await callWithKey(world, "GET", "/api/projects", mortalSecret)).status, 200);
    vi.useFakeTimers({
        now: Date.now(),
        toFake: ["Date"],
    });
    vi.advanceTimersByTime(23 * 3600 * 1000);
    assert.equal((await callWithKey(world, "GET", "/api/projects", mortalSecret)).status, 200);
    vi.advanceTimersByTime(2 * 3600 * 1000);
    assert.equal((await callWithKey(world, "GET", "/api/projects", mortalSecret)).status, 401);
    assert.equal((await callWithKey(world, "GET", "/api/projects", secret)).status, 200);

    // it is listed as expired, which the key that does not expire is not
    const listedApiKeys: ApiKeyRecord[] = await allKeys(world);

    assert.equal(listedApiKeys.find((key) => key.name === "one-day")?.isExpired(new Date()), true);
    assert.equal(listedApiKeys.find((key) => key.name === "ci-main")?.isExpired(new Date()), false);
    vi.useRealTimers();

    // an administrator revokes the key of the service account, and it is gone at once
    const ciKey: ApiKeyRecord | undefined = (await allKeys(world)).find((key) => key.name === "ci-main");
    const revokedAnswer: Answer = await post(world, `/account/keys/${ciKey?.id}/revoke`, {});

    assert.equal(revokedAnswer.status, 200);
    assert.equal((await callWithKey(world, "GET", "/api/projects", secret)).status, 401);

    // the use of a key is noted, so that an old one that nobody uses can be told from one that is
    const usedApiKey: ApiKeyRecord | undefined = (await allKeys(world)).find((key) => key.name === "one-day");

    assert.notEqual(usedApiKey?.lastUsedAt, null);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
