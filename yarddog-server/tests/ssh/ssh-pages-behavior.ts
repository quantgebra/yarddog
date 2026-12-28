import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import * as runProcessModule from "@quantgebra/workdog-runtime/utils/run-process.js";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// the world of the scenarios: a server with an ssh directory of its own whose stand-in ssh programs answer what the
// scenarios put in files, an administrator and someone who may only look
type World = {
    root: string;
    server: AuthenticatedServer;
    sshDirectory: string;
    hostKeysFile: string;
    exitFile: string;
    admin: TestBrowser;
    viewer: TestBrowser;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "ssh-pages-test-"));
    const originalPath: string | undefined = process.env.PATH;

    try {
        await installStandIns(root);
        process.env.PATH = `${path.join(root, "bin")}${path.delimiter}${originalPath}`;

        const world: World = await startWorld(root);

        try {
            await onlyAdministratorsSeeAndUseThePages(world);
            await keysAreMadeAndDeletedFromThePage(world);
            await aKeyThatExistsIsImportedFromThePage(world);
            await aMachineIsTrustedFromThePage(world);
            await aLoginIsTriedFromThePage(world);
            await sshControlsAppearOnTargetDetailForAdminsOnly(world);
            await aServerWithoutAnSshDirectoryExplainsIt();
        }
        finally {
            await world.server.stop();
        }
    }
    finally {
        process.env.PATH = originalPath;
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All ssh page scenarios passed.");
}

// =====================================================================================================================
// stand-in ssh and ssh-keyscan programs that answer what is in files of the folder
async function installStandIns(root: string): Promise<void> {
    const bin: string = path.join(root, "bin");

    await fs.mkdir(bin);
    await fs.writeFile(path.join(root, "exit"), "0");
    await fs.writeFile(
        path.join(bin, "ssh"),
        `#!/usr/bin/env bash
if [[ " $* " == *" -G "* ]]; then
    echo "hostname web.example"; echo "port 22"; echo "user deploy"; exit 0
fi
echo "login refused" >&2
exit "$(cat '${path.join(root, "exit")}')"
`,
        { mode: 0o755 },
    );
    await fs.writeFile(
        path.join(bin, "ssh-keyscan"),
        `#!/usr/bin/env bash
cat '${path.join(root, "host-keys")}'
`,
        { mode: 0o755 },
    );
}

// =====================================================================================================================
// a host key line for the machine that the stand-in programs pretend to reach, made like any key
async function hostKeyLine(root: string, name: string): Promise<string> {
    const keyFile: string = path.join(root, `host-${name}`);

    await runProcessModule.runProcess("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", keyFile]);

    return `web.example ${(await fs.readFile(`${keyFile}.pub`, "utf8")).trim().split(" ").slice(0, 2).join(" ")}`;
}

// =====================================================================================================================
async function startWorld(root: string): Promise<World> {
    const sshDirectory: string = path.join(root, "ssh");
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {
            rules: [
                {
                    role: "global-viewers",
                    grants: [{ permission: "view" }],
                },
                {
                    role: "administrators",
                    grants: [{ permission: "admin" }],
                },
            ],
        },
        "127.0.0.1",
        sshDirectory,
    );

    await authServersModule.createLocalUser(server, "root", ["administrators"], PASSWORD);
    await authServersModule.createLocalUser(server, "look", ["global-viewers"], PASSWORD);

    const admin: TestBrowser = new TestBrowser(server.baseUrl);
    const viewer: TestBrowser = new TestBrowser(server.baseUrl);

    assert.equal((await admin.login("root", PASSWORD)).status, 303);
    assert.equal((await viewer.login("look", PASSWORD)).status, 303);
    await fs.writeFile(path.join(root, "host-keys"), `${await hostKeyLine(root, "first")}\n`);

    return {
        root,
        server,
        sshDirectory,
        hostKeysFile: path.join(root, "host-keys"),
        exitFile: path.join(root, "exit"),
        admin,
        viewer,
    };
}

// =====================================================================================================================
// the id of the web-1 ssh target that the page lists, found in the link that checks its host key
function targetIdIn(text: string): string {
    const rowPattern: RegExp =
        /<a class="row-title" href="\/targets\/[0-9a-f-]{36}">web-1<\/a>[\s\S]*?\/admin\/ssh\/targets\/([0-9a-f-]{36})\/host/;

    return rowPattern.exec(text)?.[1] ?? "";
}

// =====================================================================================================================
async function onlyAdministratorsSeeAndUseThePages(world: World): Promise<void> {
    console.log("1. only administrators see the page and its menu entry, and actions need the secret of the login");

    const adminPage: Answer = await world.admin.get("/admin/ssh");

    assert.equal(adminPage.status, 200);
    assert.match(adminPage.text, /<h1>SSH<\/h1>/);
    assert.match(adminPage.text, /href="\/admin\/ssh">SSH<\/a>/);
    assert.match(adminPage.text, /web-1/);
    assert.match(adminPage.text, /<td>deploy@web-1\.example<span class="muted"> port 22<\/span><\/td>/);
    assert.match(adminPage.text, /default\s*<span class="muted">\(the default\)<\/span>/);
    assert.match(adminPage.text, /<span class="badge failure">there is no such key/);

    // someone who may only look is refused the page and every action, and does not see the entry in the menu
    const viewerToken: string = await world.viewer.csrfToken("/account");

    assert.equal((await world.viewer.get("/admin/ssh")).status, 403);
    assert.equal((await world.viewer.get("/admin/ssh/keys/new")).status, 403);
    assert.equal((await world.viewer.get("/admin/ssh/keys/import")).status, 403);
    assert.equal((await world.viewer.post("/admin/ssh/keys", { _csrf: viewerToken, name: "mine" })).status, 403);
    assert.equal((await world.viewer.get(`/admin/ssh/targets/${targetIdIn(adminPage.text)}/host`)).status, 403);
    assert.doesNotMatch((await world.viewer.get("/account")).text, /href="\/admin\/ssh"/);

    // key creation and import live on dedicated pages rather than inline forms on the list page
    assert.match(adminPage.text, /href="\/admin\/ssh\/keys\/new"/);
    assert.match(adminPage.text, /href="\/admin\/ssh\/keys\/import"/);
    assert.doesNotMatch(adminPage.text, /<textarea name="privateKey"/);
    assert.match((await world.admin.get("/admin/ssh/keys/new")).text, /<h1>New SSH key<\/h1>/);

    // an action without the secret is refused even for an administrator
    assert.equal((await world.admin.post("/admin/ssh/keys", { _csrf: "wrong", name: "x" })).status, 403);
    assert.equal((await world.admin.post("/admin/ssh/keys", { name: "x" })).status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
async function keysAreMadeAndDeletedFromThePage(world: World): Promise<void> {
    console.log("2. a key is made from the page, shown as a public key only, and deleted again");

    const token: string = await world.admin.csrfToken("/admin/ssh");
    const madeAnswer: Answer = await world.admin.post("/admin/ssh/keys", { _csrf: token, name: "payroll" });

    assert.equal(madeAnswer.status, 200);
    assert.match(madeAnswer.text, /The key &quot;payroll&quot; was made/);
    assert.match(madeAnswer.text, /ssh-ed25519 [A-Za-z0-9+/=]+ workdog:payroll made by root/);

    const storedKeyText: string = await fs.readFile(path.join(world.sshDirectory, "keys", "payroll"), "utf8");
    const body: string = storedKeyText.split("\n")[1] ?? "";

    assert.ok(body.length > 20);
    assert.equal(madeAnswer.text.includes(body), false);
    assert.equal((await fs.stat(path.join(world.sshDirectory, "keys", "payroll"))).mode & 0o077, 0);

    // a name that is not one, and one that is taken, are refused with the reason
    const badAnswer: Answer = await world.admin.post("/admin/ssh/keys", { _csrf: token, name: "../evil" });
    const takenAnswer: Answer = await world.admin.post("/admin/ssh/keys", { _csrf: token, name: "payroll" });

    assert.equal(badAnswer.status, 400);
    assert.match(badAnswer.text, /lower case letters, digits and dashes/);
    assert.equal(takenAnswer.status, 409);
    assert.match(takenAnswer.text, /There is already a key named &quot;payroll&quot;/);

    const deletedAnswer: Answer = await world.admin.post("/admin/ssh/keys/payroll/delete", { _csrf: token });

    assert.equal(deletedAnswer.status, 200);
    assert.match(deletedAnswer.text, /The key &quot;payroll&quot; was deleted/);
    assert.match(deletedAnswer.text, /No keys yet/);
    assert.equal((await world.admin.post("/admin/ssh/keys/payroll/delete", { _csrf: token })).status, 404);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aKeyThatExistsIsImportedFromThePage(world: World): Promise<void> {
    console.log("2b. a key that exists is imported from the page, and its private key is never shown");

    const file: string = path.join(world.root, "existing-key");

    await runProcessModule.runProcess("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", file]);

    const privateKey: string = await fs.readFile(file, "utf8");
    const publicKey: string = (await fs.readFile(`${file}.pub`, "utf8")).trim();
    const secret: string = privateKey.split("\n")[1] ?? "";
    const token: string = await world.admin.csrfToken("/admin/ssh/keys/import");
    const page: Answer = await world.admin.get("/admin/ssh/keys/import");

    // the form lives on its own page, with the choice of a file; the private key area is never filled in
    assert.match(page.text, /<h1>Import SSH key<\/h1>/);
    assert.match(page.text, /<textarea[\s\S]*?name="privateKey"[^>]*><\/textarea>/);
    assert.match(page.text, /data-fill-from-file="privateKey"/);

    const importedAnswer: Answer = await world.admin.post("/admin/ssh/keys/import", {
        _csrf: token,
        name: "existing",
        privateKey,
        publicKey,
    });

    assert.equal(importedAnswer.status, 200);
    assert.match(importedAnswer.text, /The key &quot;existing&quot; was imported/);
    assert.ok(importedAnswer.text.includes(publicKey.split(" ").slice(0, 2).join(" ")));
    assert.equal(importedAnswer.text.includes(secret), false);
    assert.equal((await fs.stat(path.join(world.sshDirectory, "keys", "existing"))).mode & 0o077, 0);

    // refused: the reason is shown, and the key that was sent is not sent back
    const answerAgain: Answer = await world.admin.post("/admin/ssh/keys/import", {
        _csrf: token,
        name: "existing",
        privateKey,
    });
    const junk: Answer = await world.admin.post("/admin/ssh/keys/import", {
        _csrf: token,
        name: "junk",
        privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----\nnot a key\n-----END OPENSSH PRIVATE KEY-----",
    });

    assert.equal(answerAgain.status, 409);
    assert.match(answerAgain.text, /There is already a key named &quot;existing&quot;/);
    assert.equal(answerAgain.text.includes(secret), false);
    assert.equal(junk.status, 400);
    assert.match(junk.text, /not a private key that ssh can read/);
    assert.doesNotMatch(junk.text, /\nnot a key\n/);

    // only administrators, and with the secret of the login
    const viewerToken: string = await world.viewer.csrfToken("/account");

    const postForged: (csrf: string, browser: TestBrowser) => Promise<Answer> = async (csrf, browser) =>
        browser.post("/admin/ssh/keys/import", { _csrf: csrf, name: "x", privateKey });

    assert.equal((await postForged(viewerToken, world.viewer)).status, 403);
    assert.equal((await postForged("wrong", world.admin)).status, 403);

    // it is deleted like any other
    await world.admin.post("/admin/ssh/keys/existing/delete", { _csrf: token });
    console.log("PASS\n");
}

// =====================================================================================================================
async function aMachineIsTrustedFromThePage(world: World): Promise<void> {
    console.log("3. a machine is trusted from its page by the fingerprints shown, and a changed key needs a replace");

    const token: string = await world.admin.csrfToken("/admin/ssh");
    const targetId: string = targetIdIn((await world.admin.get("/admin/ssh")).text);
    const page: Answer = await world.admin.get(`/admin/ssh/targets/${targetId}/host`);
    const fingerprint: string = /(SHA256:[A-Za-z0-9+/]+)/.exec(page.text)?.[1] ?? "";

    assert.equal(page.status, 200);
    assert.match(page.text, /No key of this machine is trusted yet/);
    assert.match(page.text, /ssh-ed25519/);
    assert.ok(fingerprint.length > 10);

    // a fingerprint that the machine does not present is refused, and nothing is written
    const wrongAnswer: Answer = await world.admin.post(
        `/admin/ssh/targets/${targetId}/trust`,
        { _csrf: token, fingerprint: "SHA256:nothing" },
    );

    assert.equal(wrongAnswer.status, 409);
    assert.match(wrongAnswer.text, /presents other keys than the ones you saw/);
    await assert.rejects(fs.readFile(path.join(world.sshDirectory, "known_hosts"), "utf8"), /ENOENT/);

    const trustedAnswer: Answer = await world.admin.post(
        `/admin/ssh/targets/${targetId}/trust`,
        { _csrf: token, fingerprint },
    );

    assert.equal(trustedAnswer.status, 200);
    assert.match(trustedAnswer.text, /web-1\.example is trusted now/);
    assert.match(trustedAnswer.text, /badge success">trusted/);
    const knownHosts: string = await fs.readFile(path.join(world.sshDirectory, "known_hosts"), "utf8");

    assert.match(knownHosts, /^web-1\.example ssh-ed25519 /);

    // the machine gets a new key: the page says so, and trusting it needs the replace box
    await fs.writeFile(world.hostKeysFile, `${await hostKeyLine(world.root, "second")}\n`);

    const changedAnswer: Answer = await world.admin.get(`/admin/ssh/targets/${targetId}/host`);
    const newFingerprint: string = /Fingerprint<\/th>[\s\S]*?(SHA256:[A-Za-z0-9+/]+)/.exec(
        changedAnswer.text,
    )?.[1] ?? "";

    assert.match(changedAnswer.text, /is <strong>not<\/strong> the one that is trusted/);
    assert.match(changedAnswer.text, /name="shouldReplace"/);

    const without: Answer = await world.admin.post(
        `/admin/ssh/targets/${targetId}/trust`,
        { _csrf: token, fingerprint: newFingerprint },
    );

    assert.equal(without.status, 409);
    assert.match(without.text, /needs your confirmation/);

    const replacedAnswer: Answer = await world.admin.post(
        `/admin/ssh/targets/${targetId}/trust`,
        { _csrf: token, fingerprint: newFingerprint, shouldReplace: "on" },
    );

    assert.equal(replacedAnswer.status, 200);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aLoginIsTriedFromThePage(world: World): Promise<void> {
    console.log("4. a login can be tried from the page, and says how it went");

    const token: string = await world.admin.csrfToken("/admin/ssh");
    const targetId: string = targetIdIn((await world.admin.get("/admin/ssh")).text);

    // the target names no key, so it uses the default one, which is not there yet and is said so
    const answerBefore: Answer = await world.admin.post(`/admin/ssh/targets/${targetId}/test`, { _csrf: token });

    assert.equal(answerBefore.status, 422);
    assert.match(answerBefore.text, /logs in with the key &quot;default&quot;, which does not exist/);
    await world.admin.post("/admin/ssh/keys", { _csrf: token, name: "default" });

    const workedAnswer: Answer = await world.admin.post(`/admin/ssh/targets/${targetId}/test`, { _csrf: token });

    assert.match(workedAnswer.text, /The login worked/);
    await fs.writeFile(world.exitFile, "255");

    const failedAnswer: Answer = await world.admin.post(`/admin/ssh/targets/${targetId}/test`, { _csrf: token });

    // a failure is shown as an error, with the status of one, and never as the notice that success is shown with
    assert.equal(failedAnswer.status, 422);
    assert.match(failedAnswer.text, /<p class="error">The login failed: login refused/);
    assert.doesNotMatch(failedAnswer.text, /class="notice"/);
    assert.match(workedAnswer.text, /<p class="notice">The login worked/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function sshControlsAppearOnTargetDetailForAdminsOnly(world: World): Promise<void> {
    console.log("4b. target detail shows ssh host-trust controls to administrators only, and returns to the target");

    const targetId: string = targetIdIn((await world.admin.get("/admin/ssh")).text);
    const adminTarget: Answer = await world.admin.get(`/targets/${targetId}`);
    const viewerTarget: Answer = await world.viewer.get(`/targets/${targetId}`);

    assert.equal(adminTarget.status, 200);
    assert.match(adminTarget.text, /SSH authentication/);
    assert.match(adminTarget.text, /deploy@web-1\.example/);
    assert.match(adminTarget.text, new RegExp(`/admin/ssh/targets/${targetId}/host\\?next=`));

    assert.equal(viewerTarget.status, 200);
    assert.doesNotMatch(viewerTarget.text, /SSH authentication/);
    assert.doesNotMatch(viewerTarget.text, /deploy@web-1\.example/);

    const token: string = await world.admin.csrfToken(`/targets/${targetId}`);
    const testedAnswer: Answer = await world.admin.post(
        `/admin/ssh/targets/${targetId}/test`,
        {
            _csrf: token,
            returnTo: `/targets/${targetId}`,
        },
    );

    assert.equal(testedAnswer.status, 303);
    assert.match(String(testedAnswer.location), new RegExp(`^/targets/${targetId}\\?sshError=`));
    console.log("PASS\n");
}

// =====================================================================================================================
async function aServerWithoutAnSshDirectoryExplainsIt(): Promise<void> {
    console.log("5. a server with no ssh directory says so on the page, and offers nothing");

    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({
    });

    try {
        await authServersModule.createLocalUser(server, "root", ["administrators"], PASSWORD);

        const admin: TestBrowser = new TestBrowser(server.baseUrl);

        await admin.login("root", PASSWORD);

        const page: Answer = await admin.get("/admin/ssh");

        assert.equal(page.status, 200);
        assert.match(page.text, /has no ssh directory/);
        assert.doesNotMatch(page.text, /New SSH key/);
        assert.doesNotMatch(page.text, /Import SSH key/);
        console.log("PASS\n");
    }
    finally {
        await server.stop();
    }
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
