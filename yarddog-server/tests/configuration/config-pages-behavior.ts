import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { GitRemote } from "@quantgebra/yarddog-server/tests/support/GitRemote.ts";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import * as configRepositoryChangesModule from "@quantgebra/yarddog-server/tests/support/ConfigRepositoryChanges.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// the world of the scenarios: a server whose configuration is the fixture configuration, an administrator, someone who
// may only look, and a folder to make config repositories in
type World = {
    root: string;
    sshDirectory: string;
    server: AuthenticatedServer;
    admin: TestBrowser;
    viewer: TestBrowser;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "config-pages-test-"));
    const originalPath: string | undefined = process.env.PATH;

    await installStandInKeyscan(root);
    process.env.PATH = `${path.join(root, "bin")}${path.delimiter}${originalPath}`;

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
        path.join(root, "ssh"),
        path.join(root, "git"),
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
            sshDirectory: path.join(root, "ssh"),
            server,
            admin,
            viewer,
        };

        await everyoneSeesTheRepositoriesAndOnlyAdministratorsChangeThem(world);
        await aConfigRepositoryIsAddedChangedReadAgainAndRemovedFromThePage(world);
        await aChangeThatMakesTheConfigurationInvalidShowsTheProblemsAndChangesNothing(world);
        await gitRepositoriesAreAddedReadAgainAndTheirMachinesTrustedFromThePage(world);
    }
    finally {
        process.env.PATH = originalPath;
        await server.stop();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All config repository page scenarios passed.");
}

// =====================================================================================================================
// a stand-in ssh-keyscan that prints what is in a file of the folder, for the machine of an ssh address
async function installStandInKeyscan(root: string): Promise<void> {
    await fs.mkdir(path.join(root, "bin"));
    await fs.writeFile(
        path.join(root, "bin", "ssh-keyscan"),
        `#!/usr/bin/env bash\ncat '${path.join(root, "host-keys")}'\n`,
        { mode: 0o755 },
    );
}

// =====================================================================================================================
// a folder with one more target, optionally inside a configuration path, which is valid with the fixture configuration
// since it is named and identified differently from the ones that are there
async function folderWithATarget(root: string, name: string, configurationPath: string = ""): Promise<string> {
    const result: string = path.join(root, name, configurationPath);

    await fs.mkdir(path.join(result, "targets"), { recursive: true });
    await fs.writeFile(
        path.join(result, "targets", `${name}.target.json`),
        JSON.stringify({
            id: crypto.randomUUID(),
            name,
            type: "ssh",
            instance: {
                user: "deploy",
                host: `${name}.example`,
            },
            workDirectory: `yarddog-work/${name}`,
            tags: ["extra"],
        }),
    );

    return result;
}

// =====================================================================================================================
async function everyoneSeesTheRepositoriesAndOnlyAdministratorsChangeThem(world: World): Promise<void> {
    console.log("1. everyone sees the config repositories, and only administrators can change them");

    const adminPage: Answer = await world.admin.get("/config");
    const viewerPage: Answer = await world.viewer.get("/config");

    assert.equal(adminPage.status, 200);
    assert.match(adminPage.text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">config<\/a>/);
    assert.match(adminPage.text, /<span class="badge kind-directory">directory<\/span>/);
    assert.match(adminPage.text, /href="\/config\/new"/);
    assert.match(adminPage.text, /Read again/);
    assert.match(adminPage.text, /action="\/config\/[0-9a-f-]{36}\/delete"/);
    assert.equal(viewerPage.status, 200);
    assert.match(viewerPage.text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">config<\/a>/);
    assert.doesNotMatch(viewerPage.text, /Add a config repository|Read again|\/delete"/);

    // someone who may only look is refused the forms and every action, and so is an administrator without the secret
    const token: string = await world.viewer.csrfToken("/account");
    const id: string = /action="\/config\/([0-9a-f-]{36})\/sync"/.exec(adminPage.text)?.[1] ?? "";

    // everyone can open the repository detail page, and only administrators see management controls there
    const detail: Answer = await world.viewer.get(`/config/${id}`);

    assert.equal(detail.status, 200);
    assert.match(detail.text, /<h1>config<\/h1>/);
    assert.doesNotMatch(detail.text, /Read again|\/delete"/);

    assert.equal((await world.viewer.get("/config/new")).status, 403);
    assert.equal((await world.viewer.get(`/config/${id}/edit`)).status, 403);
    assert.equal((await world.viewer.post("/config", { _csrf: token, name: "x", location: "/tmp" })).status, 403);
    assert.equal((await world.viewer.post(`/config/${id}/sync`, { _csrf: token })).status, 403);
    assert.equal((await world.viewer.post(`/config/${id}/delete`, { _csrf: token })).status, 403);
    assert.equal((await world.admin.post(`/config/${id}/sync`, { _csrf: "wrong" })).status, 403);
    console.log("PASS\n");
}

// =====================================================================================================================
// the page of config repositories once the worker has done the changes that were asked for
async function settled(world: World): Promise<Answer> {
    await world.server.deployServer.worker.whenIdle();

    const result: Answer = await world.admin.get("/config");

    return result;
}

// =====================================================================================================================
async function aConfigRepositoryIsAddedChangedReadAgainAndRemovedFromThePage(world: World): Promise<void> {
    console.log("2. a config repository is added, changed, read again and removed from the page, and is then in use");

    const token: string = await world.admin.csrfToken("/config");
    const repositoryRoot: string = path.join(world.root, "extra-one");
    const folder: string = await folderWithATarget(world.root, "extra-one", "resources");
    const form: Answer = await world.admin.get("/config/new");

    await fs.writeFile(path.join(repositoryRoot, "README.md"), "Repository documentation.");
    await fs.writeFile(path.join(repositoryRoot, "supporting.example.json"), "{}");

    assert.equal(form.status, 200);
    assert.match(form.text, /<h1>Add a config repository<\/h1>/);
    assert.match(form.text, /<label for="config-path">Configuration path/);

    // added: the page says that it was asked for at once; once the worker did it, the page shows the change as done
    // and the repository with what it defines, and the target is in the configuration
    const addedAnswer: Answer = await world.admin.post(
        "/config",
        {
            _csrf: token,
            name: "extra-one",
            location: repositoryRoot,
            path: "resources",
        },
    );

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /Adding &quot;extra-one&quot; was asked for\./);

    const addedPage: Answer = await settled(world);

    assert.match(addedPage.text, /Add &quot;extra-one&quot;/);
    assert.match(addedPage.text, /<span class="badge success">done<\/span>/);
    assert.match(addedPage.text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">extra-one<\/a>/);
    assert.match(addedPage.text, /extra-one\.target\.json/);
    assert.match(addedPage.text, /configuration: resources/);
    assert.equal(world.server.deployServer.automationServer.targets.hasByName("extra-one"), true);

    // changed: renamed, and the form is shown with what is there
    const records: ConfigRepositoryRecord[] = await configRepositoryChangesModule.list(world.server.deployServer);
    const record: ConfigRepositoryRecord | undefined = records.find((item) => item.name === "extra-one");
    const id: string = record?.id ?? "";
    const edit: Answer = await world.admin.get(`/config/${id}/edit`);

    assert.equal(record?.path, "resources");
    assert.match(edit.text, /value="extra-one"/);
    assert.match(edit.text, new RegExp(`value="${repositoryRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(edit.text, /id="config-path"\s+name="path"\s+value="resources"/);

    const renamedAnswer: Answer = await world.admin.post(
        `/config/${id}`,
        {
            _csrf: token,
            name: "extras",
            location: repositoryRoot,
            path: "resources",
        },
    );

    assert.match(renamedAnswer.text, /The change to &quot;extras&quot; was asked for\./);
    assert.match((await settled(world)).text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">extras<\/a>/);

    // read again: a file that was added to the folder is in use after it
    await fs.writeFile(
        path.join(folder, "targets", "extra-two.target.json"),
        JSON.stringify({
            id: crypto.randomUUID(),
            name: "extra-two",
            type: "ssh",
            instance: {
                user: "deploy",
                host: "extra-two.example",
            },
            workDirectory: "yarddog-work/extra-two",
        }),
    );

    const answerAgain: Answer = await world.admin.post(`/config/${id}/sync`, { _csrf: token });

    assert.match(answerAgain.text, /Reading &quot;extras&quot; again was asked for\./);
    await settled(world);
    assert.equal(world.server.deployServer.automationServer.targets.hasByName("extra-two"), true);

    // removed
    const removedAnswer: Answer = await world.admin.post(`/config/${id}/delete`, { _csrf: token });

    assert.match(removedAnswer.text, /Removing &quot;extras&quot; was asked for\./);
    assert.doesNotMatch((await settled(world)).text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">extras<\/a>/);
    assert.equal(world.server.deployServer.automationServer.targets.hasByName("extra-two"), false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aChangeThatMakesTheConfigurationInvalidShowsTheProblemsAndChangesNothing(world: World): Promise<void> {
    console.log("3. a change that makes the configuration invalid shows the problems and changes nothing");

    const token: string = await world.admin.csrfToken("/config");
    const generationBefore: number = world.server.deployServer.liveConfiguration.generation;

    // a folder that is not a folder is refused on the form, with what was entered
    const missingAnswer: Answer = await world.admin.post(
        "/config",
        { _csrf: token, name: "nowhere", location: path.join(world.root, "nowhere") },
    );

    assert.equal(missingAnswer.status, 400);
    assert.match(missingAnswer.text, /is not a folder on the machine of the server/);
    assert.match(missingAnswer.text, /value="nowhere"/);

    // a target that is defined twice makes a configuration that is not valid, so the worker refuses the change, and
    // the page shows it as refused with the problem
    const twiceFolder: string = path.join(world.root, "twice");

    await fs.mkdir(path.join(twiceFolder, "targets"), { recursive: true });
    await fs.cp(
        path.join(world.server.deployServer.repositories.all()[0]?.root ?? "", "targets", "web-1.target.json"),
        path.join(twiceFolder, "targets", "web-1.target.json"),
    );

    const askedAnswer: Answer = await world.admin.post(
        "/config",
        { _csrf: token, name: "twice", location: twiceFolder },
    );
    const refusedAnswer: Answer = await settled(world);

    assert.equal(askedAnswer.status, 200);
    assert.match(refusedAnswer.text, /<span class="badge failure">refused<\/span>/);
    assert.match(refusedAnswer.text, /Adding &quot;twice&quot; would make a configuration that is not valid/);
    assert.match(refusedAnswer.text, /web-1/);
    assert.equal(world.server.deployServer.liveConfiguration.generation, generationBefore);
    assert.doesNotMatch(refusedAnswer.text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">twice<\/a>/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function gitRepositoriesAreAddedReadAgainAndTheirMachinesTrustedFromThePage(world: World): Promise<void> {
    console.log("4. git repositories are added and read again from the page, and an ssh address's machine is trusted");

    const token: string = await world.admin.csrfToken("/config");
    const remote: GitRemote = await GitRemote.create(
        world.root,
        "pages",
        await folderWithATarget(world.root, "git-seed"),
    );

    await remote.commit("place the configuration in a subdirectory", async () => {
        await fs.mkdir(path.join(remote.work, "resources"));
        await fs.rename(path.join(remote.work, "targets"), path.join(remote.work, "resources", "targets"));
        await fs.writeFile(path.join(remote.work, "README.md"), "Repository documentation.");
        await fs.writeFile(path.join(remote.work, "supporting.example.json"), "{}");
    });

    const form: Answer = await world.admin.get("/config/new");

    // the form offers separate folder path and git url fields, git keys/tokens, and never shows a token
    assert.match(form.text, /<label for="config-directory-location">Folder path<\/label>/);
    assert.match(form.text, /<label for="config-git-location">Git URL<\/label>/);
    assert.match(form.text, /<option value="git">A git repository<\/option>/);
    assert.match(form.text, /name="credential"/);
    assert.match(form.text, /type="password" name="token" value=""/);
    assert.match(form.text, /How to generate a GitHub access token/);
    assert.match(form.text, /https:\/\/github\.com\/settings\/personal-access-tokens\/new/);
    assert.match(form.text, /href="\/config\/trust-host|action="\/config\/trust-host"/);

    // added: fetched, its commit shown, and what it defines is in use
    const addedAnswer: Answer = await world.admin.post("/config", {
        _csrf: token,
        name: "from-git",
        type: "git",
        gitLocation: remote.url(),
        path: "resources",
        pollMinutes: "5",
    });
    const head: string = await remote.head();

    const addedPage: Answer = await settled(world);

    assert.equal(addedAnswer.status, 200);
    assert.match(addedAnswer.text, /Adding &quot;from-git&quot; was asked for\./);
    assert.match(addedPage.text, new RegExp(`<code>${head.slice(0, 10)}</code>`));
    assert.match(addedPage.text, /every 5 minute\(s\)/);
    assert.match(addedPage.text, /configuration: resources/);

    // a new commit is in use after the repository is read again from the page
    const records: ConfigRepositoryRecord[] = await configRepositoryChangesModule.list(world.server.deployServer);
    const record: ConfigRepositoryRecord | undefined = records.find((item) => item.name === "from-git");
    const id: string = record?.id ?? "";

    assert.equal(record?.path, "resources");

    const newestCommit: string = await remote.commit("add a target", async () => {
        await fs.writeFile(
            path.join(remote.work, "resources", "targets", "from-git.target.json"),
            JSON.stringify({
                id: crypto.randomUUID(),
                name: "from-git-target",
                type: "ssh",
                instance: {
                    user: "deploy",
                    host: "from-git.example",
                },
                workDirectory: "yarddog-work/from-git",
            }),
        );
    });
    await world.admin.post(`/config/${id}/sync`, { _csrf: token });
    assert.match((await settled(world)).text, new RegExp(`<code>${newestCommit.slice(0, 10)}</code>`));
    assert.equal(world.server.deployServer.automationServer.targets.hasByName("from-git-target"), true);

    // an address that cannot be fetched is refused by the worker with the reason, and a token is never shown
    const askedAnswer: Answer = await world.admin.post("/config", {
        _csrf: token,
        name: "nowhere",
        type: "git",
        location: `file://${path.join(world.root, "nowhere.git")}`,
        credential: "none",
        token: "must-not-come-back",
    });

    const refusedAnswer: Answer = await settled(world);

    assert.equal(askedAnswer.status, 200);
    assert.doesNotMatch(askedAnswer.text, /must-not-come-back/);
    assert.match(refusedAnswer.text, /The repository could not be read: /);
    assert.doesNotMatch(refusedAnswer.text, /must-not-come-back/);

    // a credential that does not fit the address is refused
    const mismatch: Answer = await world.admin.post("/config", {
        _csrf: token,
        name: "mismatch",
        type: "git",
        location: "https://example.test/x.git",
        credential: "ssh",
        sshKey: "k",
    });

    assert.equal(mismatch.status, 400);
    assert.match(mismatch.text, /An ssh address is fetched with a key of the server/);

    // the machine of an ssh address is trusted by the fingerprint that was shown, before the repository is added
    const keyFile: string = path.join(world.root, "git-host-key");

    await runProcessModule.runProcess("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", keyFile]);

    const publicKey: string = (await fs.readFile(`${keyFile}.pub`, "utf8")).trim().split(" ").slice(0, 2).join(" ");

    await fs.writeFile(path.join(world.root, "host-keys"), `github.com ${publicKey}\n`);

    const address: string = encodeURIComponent("git@github.com:team/config.git");
    const scan: Answer = await world.admin.get(`/config/trust-host?location=${address}`);
    const fingerprint: string = /(SHA256:[A-Za-z0-9+/]+)/.exec(scan.text)?.[1] ?? "";

    assert.equal(scan.status, 200);
    assert.match(scan.text, /No key of this machine is trusted yet/);
    assert.ok(fingerprint.length > 10);
    assert.equal((await world.viewer.get(`/config/trust-host?location=${address}`)).status, 403);

    const wrongAnswer: Answer = await world.admin.post(
        "/config/trust-host",
        { _csrf: token, location: "git@github.com:team/config.git", fingerprint: "SHA256:nothing" },
    );

    assert.equal(wrongAnswer.status, 409);
    assert.match(wrongAnswer.text, /presents other keys than the ones you saw/);

    const trustedAnswer: Answer = await world.admin.post(
        "/config/trust-host",
        { _csrf: token, location: "git@github.com:team/config.git", fingerprint },
    );
    const knownHosts: string = await fs.readFile(path.join(world.sshDirectory, "known_hosts"), "utf8");

    assert.match(trustedAnswer.text, /github\.com is trusted now/);
    assert.match(knownHosts, /^github\.com ssh-ed25519 /);

    // an address that is not an ssh address has no machine to trust
    const web: string = encodeURIComponent("https://github.com/x/y");
    const notSsh: Answer = await world.admin.get(`/config/trust-host?location=${web}`);

    assert.equal(notSsh.status, 422);
    assert.match(notSsh.text, /Only an ssh address has a machine to trust/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
