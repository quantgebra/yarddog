import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";
const PROJECT_ID: string = "b0000000-0000-4000-8000-000000000001";
const REPOSITORY_ID: string = "d0000000-0000-4000-8000-000000000001";

// =====================================================================================================================
// the world of the scenarios: a server whose configuration is the fixture configuration, which has one package
// repository that logs in (named artifacts), an administrator and someone who may only look
type World = {
    root: string;
    server: AuthenticatedServer;
    admin: TestBrowser;
    viewer: TestBrowser;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "credential-pages-test-"));
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {},
        "127.0.0.1",
        null,
        null,
        path.join(root, "credentials"),
    );

    try {
        await authServersModule.createLocalUser(server, "root", ["administrators"], PASSWORD);
        await authServersModule.createLocalUser(server, "look", ["global-viewers"], PASSWORD);

        const admin: TestBrowser = new TestBrowser(server.baseUrl);
        const viewer: TestBrowser = new TestBrowser(server.baseUrl);

        assert.equal((await admin.login("root", PASSWORD)).status, 303);
        assert.equal((await viewer.login("look", PASSWORD)).status, 303);

        const world: World = {
            root,
            server,
            admin,
            viewer,
        };

        await onlyAdministratorsSeeTheCredentialsAndTheMissingOneIsOfferedToBeAdded(world);
        await aReleaseIsRefusedUntilTheCredentialOfItsPackageRepositoryHasBeenAdded(world);
        await aCredentialIsAddedChangedTriedAndDeletedFromThePagesWithoutEverShowingThePassword(world);
        await aSecretValueIsAddedFromThePageAndNeverShown(world);
    }
    finally {
        await server.stop();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All credential page scenarios passed.");
}

// =====================================================================================================================
async function onlyAdministratorsSeeTheCredentialsAndTheMissingOneIsOfferedToBeAdded(world: World): Promise<void> {
    console.log("1. only administrators see the credentials, and a repository's missing one is offered to be added");

    const page: Answer = await world.admin.get("/admin/credentials");

    assert.equal(page.status, 200);
    assert.match(page.text, /<h1>Credentials<\/h1>/);
    assert.match(page.text, /<a class="current" href="\/admin\/credentials">Credentials<\/a>/);
    assert.match(page.text, /No credentials yet\./);
    assert.match(page.text, /<code>artifacts<\/code> <span class="muted">login<\/span>\s*<span class="badge failure">/);
    assert.match(page.text, /href="\/admin\/credentials\/new\?name=artifacts&amp;kind=login"/);

    // the variables of an environment that name a secret are needs too, to be added as a secret value
    assert.match(page.text, /<td>environment Prod<\/td>/);
    assert.match(page.text, /<code>fixture-token<\/code> <span class="muted">secret value<\/span>/);
    assert.match(page.text, /href="\/admin\/credentials\/new\?name=fixture-token&amp;kind=value"/);

    // the others are told it is not for them, and cannot add anything either
    const token: string = await world.viewer.csrfToken("/account");

    assert.equal((await world.viewer.get("/admin/credentials")).status, 403);
    assert.equal((await world.viewer.get("/admin/credentials/new")).status, 403);
    assert.equal(
        (await world.viewer.post("/admin/credentials", {
            _csrf: token,
            name: "artifacts",
            userName: "u",
            password: "p",
        })).status,
        403,
    );
    assert.equal(world.server.deployServer.credentialService !== null, true);

    // everybody can see on the page of the repository that it needs a credential, but only an administrator is offered
    // to add it
    const forAdmin: Answer = await world.admin.get(`/package-repositories/${REPOSITORY_ID}`);
    const forViewer: Answer = await world.viewer.get(`/package-repositories/${REPOSITORY_ID}`);

    for (const text of [forAdmin.text, forViewer.text]) {
        assert.match(text, /It logs in with the credential <code>artifacts<\/code>/);
        assert.match(text, /<span class="badge failure">not added<\/span>/);
    }

    assert.match(forAdmin.text, /href="\/admin\/credentials\/new\?name=artifacts">Add it</);
    assert.doesNotMatch(forViewer.text, /\/admin\/credentials\/new/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aReleaseIsRefusedUntilTheCredentialOfItsPackageRepositoryHasBeenAdded(world: World): Promise<void> {
    console.log("2. a release is refused, saying why, while its package repository's credential is not added");

    const token: string = await world.admin.csrfToken("/releases");
    const refusedAnswer: Answer = await world.admin.post("/releases", {
        _csrf: token,
        projectId: PROJECT_ID,
        version: "1.0",
    });

    assert.equal(refusedAnswer.status, 422);
    assert.match(
        refusedAnswer.text,
        new RegExp(
            "No release of the project &quot;Fixture Project&quot; can be made yet: The package repository "
            + "&quot;artifacts&quot; needs the credential &quot;artifacts&quot;",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function aCredentialIsAddedChangedTriedAndDeletedFromThePagesWithoutEverShowingThePassword(
    world: World,
): Promise<void> {
    console.log("3. a credential is added, changed, tried and deleted from the pages, and the password is never shown");

    const token: string = await world.admin.csrfToken("/admin/credentials");
    const form: Answer = await world.admin.get("/admin/credentials/new?name=artifacts");

    assert.equal(form.status, 200);
    assert.match(form.text, /<h1>Add a credential<\/h1>/);
    assert.match(form.text, /name="name" value="artifacts"/);
    assert.match(form.text, /name="password" type="password" value=""/);

    const addedAnswer: Answer = await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "artifacts",
        userName: "alice",
        password: "pa55w0rd-of-alice",
    });

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /The credential &quot;artifacts&quot; was saved\./);
    assert.match(addedAnswer.text, /<span class="badge success">added<\/span>/);
    assert.match(addedAnswer.text, /login as <code>alice<\/code>/);
    assert.match(addedAnswer.text, /<td>package repository artifacts<\/td>/);
    assert.equal(addedAnswer.text.includes("pa55w0rd"), false);

    const file: string = path.join(world.root, "credentials", "artifacts.json");

    assert.equal((await fs.stat(file)).mode & 0o077, 0);
    assert.match(await fs.readFile(file, "utf8"), /pa55w0rd-of-alice/);

    const forViewer: Answer = await world.viewer.get(`/package-repositories/${REPOSITORY_ID}`);

    assert.match(forViewer.text, /<span class="badge success">added<\/span>/);

    // with the credential added the release gets past the check, and is refused only for the versions it lacks
    const releaseToken: string = await world.admin.csrfToken("/releases");
    const release: Answer = await world.admin.post("/releases", {
        _csrf: releaseToken,
        projectId: PROJECT_ID,
        version: "1.0",
    });

    assert.doesNotMatch(release.text, /needs the credential/);
    assert.match(release.text, /Name the version of every package of the release/);

    // a form that is refused is shown again with what was entered, and not the password
    const answerAgain: Answer = await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "artifacts",
        userName: "mallory",
        password: "never-echoed-pw",
    });

    assert.equal(answerAgain.status, 409);
    assert.match(answerAgain.text, /<p class="error">There is already a credential named &quot;artifacts&quot;\./);
    assert.match(answerAgain.text, /name="userName" value="mallory"/);
    assert.equal(answerAgain.text.includes("never-echoed-pw"), false);

    const invalidAnswer: Answer = await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "Bad Name",
        userName: "u",
        password: "p",
    });

    assert.equal(invalidAnswer.status, 400);
    assert.match(invalidAnswer.text, /lower case letters, digits and dashes/);

    // its form has the user name and never the password, and changing it with no password keeps the password
    const edit: Answer = await world.admin.get("/admin/credentials/artifacts/edit");

    assert.match(edit.text, /<h1>Credential artifacts<\/h1>/);
    assert.match(edit.text, /name="userName" value="alice"/);
    assert.match(edit.text, /Leave it empty to keep the password that is there\./);
    assert.equal(edit.text.includes("pa55w0rd"), false);
    assert.equal((await world.admin.get("/admin/credentials/nothing/edit")).status, 404);

    const changedAnswer: Answer = await world.admin.post("/admin/credentials/artifacts", {
        _csrf: token,
        userName: "bob",
        password: "",
    });

    assert.equal(changedAnswer.status, 200);
    assert.match(changedAnswer.text, /login as <code>bob<\/code>/);
    assert.match(await fs.readFile(file, "utf8"), /"userName":"bob","password":"pa55w0rd-of-alice"/);

    // it is tried: the repository of the fixture configuration is not there, and the page says so as an error
    const triedAnswer: Answer = await world.admin.post(
        "/admin/credentials/repositories/artifacts/check",
        { _csrf: token },
    );

    assert.equal(triedAnswer.status, 422);
    assert.match(triedAnswer.text, /<p class="error">The package repository could not be used: /);

    // a credential that a repository uses is not deleted, and one that nobody uses is
    const usedAnswer: Answer = await world.admin.post("/admin/credentials/artifacts/delete", { _csrf: token });

    assert.equal(usedAnswer.status, 409);
    assert.match(
        usedAnswer.text,
        /<p class="error">The credential &quot;artifacts&quot; is used by the package repository/,
    );
    assert.equal((await fs.readdir(path.join(world.root, "credentials"))).includes("artifacts.json"), true);
    await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "spare",
        userName: "carol",
        password: "pw",
    });

    const deletedAnswer: Answer = await world.admin.post("/admin/credentials/spare/delete", { _csrf: token });

    assert.equal(deletedAnswer.status, 200);
    assert.match(deletedAnswer.text, /The credential &quot;spare&quot; was deleted\./);
    assert.equal((await fs.readdir(path.join(world.root, "credentials"))).includes("spare.json"), false);

    // the secret of the login is needed
    assert.equal(
        (await world.admin.post("/admin/credentials/artifacts/delete", { _csrf: "wrong" })).status,
        403,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function aSecretValueIsAddedFromThePageAndNeverShown(world: World): Promise<void> {
    console.log("4. a secret value is added from the page for the variables that name it, and is never shown");

    const token: string = await world.admin.csrfToken("/admin/credentials");
    const form: Answer = await world.admin.get("/admin/credentials/new?name=fixture-token&kind=value");

    assert.equal(form.status, 200);
    assert.match(form.text, /name="name" value="fixture-token"/);
    assert.match(form.text, /<option value="value" selected>/);
    assert.match(form.text, /name="value" type="password" value=""/);
    assert.match(form.text, /data-when-credential-kind="value"\s*>/);
    assert.match(form.text, /data-when-credential-kind="login" hidden/);

    const refusedAnswer: Answer = await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "fixture-token",
        kind: "value",
        value: "",
    });

    assert.equal(refusedAnswer.status, 400);
    assert.match(refusedAnswer.text, /Enter the secret value\./);

    const addedAnswer: Answer = await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "fixture-token",
        kind: "value",
        value: "token-value-of-prod",
    });

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /The credential &quot;fixture-token&quot; was saved\./);
    assert.match(addedAnswer.text, /secret value<\/td>\s*<td>environment Prod<\/td>/);
    assert.equal(addedAnswer.text.includes("token-value-of-prod"), false);
    assert.match(
        await fs.readFile(path.join(world.root, "credentials", "fixture-token.json"), "utf8"),
        /"value":"token-value-of-prod"/,
    );

    // its form says what it is and has no value in it, and changing it with nothing entered keeps the value
    const edit: Answer = await world.admin.get("/admin/credentials/fixture-token/edit");

    assert.match(edit.text, /<option value="value" selected>/);
    assert.match(edit.text, /Leave it empty to keep the value that is there\./);
    assert.equal(edit.text.includes("token-value-of-prod"), false);
    assert.equal(
        (await world.admin.post("/admin/credentials/fixture-token", {
            _csrf: token,
            kind: "value",
            value: "",
        })).status,
        200,
    );
    assert.match(
        await fs.readFile(path.join(world.root, "credentials", "fixture-token.json"), "utf8"),
        /token-value-of-prod/,
    );

    // it is used by the environment as a secret value, so it cannot be deleted or switched to a login
    const usedAnswer: Answer = await world.admin.post("/admin/credentials/fixture-token/delete", { _csrf: token });

    assert.equal(usedAnswer.status, 409);
    assert.match(usedAnswer.text, /is used by the environment Prod/);

    const refusedKindSwitch: Answer = await world.admin.post("/admin/credentials/fixture-token", {
        _csrf: token,
        kind: "login",
        userName: "token",
        password: "secret",
    });
    assert.equal(refusedKindSwitch.status, 409);
    assert.match(refusedKindSwitch.text, /is used by the environment Prod/);

    // if a repository's login credential was accidentally added as a secret value, the UI offers Change kind and lets
    // the administrator switch it to a login in place (or delete it)
    await fs.rm(path.join(world.root, "credentials", "artifacts.json"));
    const wrongAdded: Answer = await world.admin.post("/admin/credentials", {
        _csrf: token,
        name: "artifacts",
        kind: "value",
        value: "pr_api_key_entered_as_value",
    });
    assert.equal(wrongAdded.status, 200);
    assert.match(wrongAdded.text, /added as the other kind/);
    assert.match(wrongAdded.text, /href="\/admin\/credentials\/artifacts\/edit\?kind=login">Change kind</);

    const changeKindForm: Answer = await world.admin.get("/admin/credentials/artifacts/edit?kind=login");
    assert.equal(changeKindForm.status, 200);
    assert.match(changeKindForm.text, /<option value="login" selected>/);
    assert.doesNotMatch(changeKindForm.text, /Leave it empty to keep the password that is there\./);

    const convertedAnswer: Answer = await world.admin.post("/admin/credentials/artifacts", {
        _csrf: token,
        kind: "login",
        userName: "token",
        password: "pr_converted_api_key",
    });
    assert.equal(convertedAnswer.status, 200);
    assert.match(convertedAnswer.text, /login as <code>token<\/code>/);
    assert.doesNotMatch(convertedAnswer.text, /added as the other kind/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
