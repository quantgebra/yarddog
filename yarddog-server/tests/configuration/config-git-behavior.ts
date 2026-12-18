import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import type { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { ConfigRepositoryInput } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import * as configRepositoryChangesModule from "@quantgebra/yarddog-server/tests/support/ConfigRepositoryChanges.ts";
import { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { GitClient } from "@quantgebra/yarddog-runtime/configuration/GitClient.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";

const ADMIN: Actor = new Actor("a1", "root", "Root", "local", ["administrators"], [new Grant("admin", null)]);

// =====================================================================================================================
// the world of the scenarios: a server that can fetch git repositories into a folder of its own, and a git repository
// on this machine to fetch, with a working folder to commit to it
type World = {
    root: string;
    server: DeployServer;
    gitDirectory: string;
    remote: string;
    work: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "config-git-test-"));
    const gitDirectory: string = path.join(root, "git");
    const server: DeployServer = await DeployServer.create(new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        new ConfigRepositories([]),
        ":memory:",
        false,
        null,
        null,
        null,
        gitDirectory,
    ));

    try {
        const world: World = {
            root,
            server,
            gitDirectory,
            remote: path.join(root, "remote.git"),
            work: path.join(root, "work"),
        };

        await makeRemote(world);
        await aGitRepositoryIsFetchedAndItsFilesAreTheConfiguration(world);
        await aNewCommitIsReadAgainAndAnInvalidOneNeverReplacesTheGoodOne(world);
        await aBranchATagOrACommitCanBeChosenAndAChoiceThatIsNotThereIsRefused(world);
        await whatCannotBeFetchedOrIsNotValidIsRefusedAndLeavesNothingBehind(world);
        await repositoriesAreReadAgainOnTheirIntervalAndOnlyWhenDue(world);
        await whatIsRemovedIsDeletedAndWhatTheServerRunsGitWithIsStrict(world);
    }
    finally {
        await server.close();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All config git scenarios passed.");
}

// =====================================================================================================================
// runs git in a folder, as someone who has no settings of their own
async function git(folder: string, ...args: string[]): Promise<string> {
    const result: runProcessModule.ProcessResult = await runProcessModule.runProcess("git", args, {
        workingDirectory: folder,
        environment: {
            GIT_AUTHOR_NAME: "Tester",
            GIT_AUTHOR_EMAIL: "tester@example.test",
            GIT_COMMITTER_NAME: "Tester",
            GIT_COMMITTER_EMAIL: "tester@example.test",
            GIT_CONFIG_GLOBAL: "/dev/null",
        },
    });

    assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);

    return result.stdout.trim();
}

// =====================================================================================================================
// makes the repository that is fetched, with the fixture configuration in its first commit
async function makeRemote(world: World): Promise<void> {
    const fixture: string = path.join(pathsModule.FIXTURES_DIRECTORY, "config");

    await fs.mkdir(world.work, { recursive: true });
    await git(world.root, "init", "--bare", "--quiet", "--initial-branch=main", world.remote);
    await git(world.work, "init", "--quiet", "--initial-branch=main");
    await fs.cp(fixture, world.work, { recursive: true });
    await git(world.work, "add", "--all");
    await git(world.work, "commit", "--quiet", "--message", "the first commit");
    await git(world.work, "remote", "add", "origin", world.remote);
    await git(world.work, "push", "--quiet", "origin", "main");
}

// =====================================================================================================================
// commits a change to the repository and pushes it, and returns the commit
async function commit(world: World, message: string, change: () => Promise<void>): Promise<string> {
    await change();
    await git(world.work, "add", "--all");
    await git(world.work, "commit", "--quiet", "--message", message);
    await git(world.work, "push", "--quiet", "origin", "main");

    return git(world.work, "rev-parse", "HEAD");
}

// =====================================================================================================================
// the name of the config repository that the first project is defined in
function repositoryOfTheProject(server: DeployServer): string | undefined {
    const project: string = server.projects.all()[0]?.id ?? "";

    return server.originOf(server.projects.sources.fileOf(project))?.repositoryName;
}

// =====================================================================================================================
async function rejectionOf(promise: Promise<unknown>): Promise<ConfigRepositoryError | null> {
    let result: ConfigRepositoryError | null = null;

    try {
        await promise;
    }
    catch (error) {
        result = error instanceof ConfigRepositoryError ? error : null;
    }

    return result;
}

// =====================================================================================================================
async function recordNamed(world: World, name: string): Promise<ConfigRepositoryRecord> {
    const records: ConfigRepositoryRecord[] = await configRepositoryChangesModule.list(world.server);
    const result: ConfigRepositoryRecord | undefined = records.find((item) => item.name === name);

    if (result === undefined) {
        throw new Error(`there is no config repository ${name}`);
    }

    return result;
}

// =====================================================================================================================
async function aGitRepositoryIsFetchedAndItsFilesAreTheConfiguration(world: World): Promise<void> {
    console.log("1. a git repository is fetched, its commit is written to a folder, and its files are in use");

    const head: string = await git(world.work, "rev-parse", "HEAD");
    const addedConfigRepository: ConfigRepositoryRecord = await configRepositoryChangesModule.add(world.server, ADMIN, {
        name: "team",
        type: "git",
        location: `file://${world.remote}`,
    });

    assert.deepEqual(
        [addedConfigRepository.commit, addedConfigRepository.fetchedCommit, addedConfigRepository.syncState],
        [head, head, "ok"],
    );
    assert.equal(
        addedConfigRepository.checkoutPath,
        path.join(world.gitDirectory, "checkouts", addedConfigRepository.id, head),
    );
    assert.deepEqual(world.server.projects.all().map((project) => project.name), ["Fixture Project"]);
    assert.equal(world.server.repositories.all()[0]?.type, "git");

    // the folder has the files of the commit and nothing of git, and the files of the configuration are read from it
    assert.deepEqual((await fs.readdir(addedConfigRepository.checkoutPath)).sort(), [
        "environments",
        "package-repositories",
        "pipelines",
        "processes",
        "projects",
        "targets",
    ]);
    assert.equal(repositoryOfTheProject(world.server), "team");

    // the configuration in use says where it came from: this repository, and the commit that was read
    assert.deepEqual(world.server.liveConfiguration.origins, [
        {
            repository: "team",
            type: "git",
            location: `file://${world.remote}`,
            path: "",
            ref: "",
            commit: head,
        },
    ]);
    console.log("PASS\n");
}

// =====================================================================================================================
// the commit of the team repository that the configuration in use says it was read from
function commitInUse(world: World): string {
    return world.server.liveConfiguration.origins.find((origin) => origin.repository === "team")?.commit ?? "";
}

// =====================================================================================================================
async function aNewCommitIsReadAgainAndAnInvalidOneNeverReplacesTheGoodOne(world: World): Promise<void> {
    console.log("2. a new commit is read again, and a commit that is not valid never replaces the last good one");

    const team: ConfigRepositoryRecord = await recordNamed(world, "team");
    const firstCommit: string = team.commit;
    const generation: number = world.server.liveConfiguration.generation;

    // nothing new: nothing is read, and the configuration in use is the same one
    assert.deepEqual((await configRepositoryChangesModule.sync(world.server, ADMIN, team.id)).problems, []);
    assert.equal(world.server.liveConfiguration.generation, generation);

    // a new commit with a new target: it is in use after the repository is read again, and the old folder is deleted
    const secondCommit: string = await commit(world, "add a target", async () => {
        await fs.writeFile(
            path.join(world.work, "targets", "extra.target.json"),
            JSON.stringify({
                id: "a0000000-0000-4000-8000-0000000000e1",
                name: "extra-1",
                type: "ssh",
                instance: {
                    user: "deploy",
                    host: "alpha.example",
                },
                workDirectory: "yarddog-work/extra-1",
            }),
        );
    });

    assert.deepEqual((await configRepositoryChangesModule.sync(world.server, ADMIN, team.id)).problems, []);

    const readConfigRepository: ConfigRepositoryRecord = await recordNamed(world, "team");

    assert.deepEqual(
        [readConfigRepository.commit, readConfigRepository.fetchedCommit, readConfigRepository.syncState],
        [secondCommit, secondCommit, "ok"],
    );
    assert.equal(world.server.automationServer.targets.hasByName("extra-1"), true);
    assert.deepEqual(await fs.readdir(path.join(world.gitDirectory, "checkouts", team.id)), [secondCommit]);
    assert.equal(commitInUse(world), secondCommit);

    // a commit that does not make a valid configuration is fetched but not used: the good one stays, with what is wrong
    const projectFile: string = path.join(world.work, "projects", "fixture-project", "fixture-project.project.json");
    const goodText: string = await fs.readFile(projectFile, "utf8");
    const brokenCommit: string = await commit(world, "break the project", async () => {
        await fs.writeFile(projectFile, goodText.replace('"pipeline": "standard"', '"pipeline": "no-such-pipeline"'));
    });
    const failedConfigurationReport: ConfigurationReport = await configRepositoryChangesModule.sync(
        world.server,
        ADMIN,
        team.id,
    );
    const stuckConfigRepository: ConfigRepositoryRecord = await recordNamed(world, "team");

    assert.ok(failedConfigurationReport.problems.some((problem) => /no-such-pipeline/.test(problem)));
    assert.deepEqual(
        [stuckConfigRepository.commit, stuckConfigRepository.fetchedCommit, stuckConfigRepository.syncState],
        [secondCommit, brokenCommit, "failed"],
    );
    assert.match(stuckConfigRepository.syncMessage, /no-such-pipeline/);
    assert.deepEqual(world.server.projects.all().map((project) => project.name), ["Fixture Project"]);
    assert.equal(world.server.automationServer.targets.hasByName("extra-1"), true);
    assert.ok(world.server.liveConfiguration.problems.length > 0);

    // what the configuration says it came from is the last good commit and not the one that was refused
    assert.equal(commitInUse(world), secondCommit);

    // the commit in use keeps its folder, and the broken one does not stay in use if the server is started again
    assert.equal((await fs.readdir(path.join(world.gitDirectory, "checkouts", team.id))).includes(secondCommit), true);

    // a commit that puts it right is used
    const fixedCommit: string = await commit(world, "put it right", async () => {
        await fs.writeFile(projectFile, goodText);
    });

    assert.deepEqual((await configRepositoryChangesModule.sync(world.server, ADMIN, team.id)).problems, []);

    const configRepositoryAfter: ConfigRepositoryRecord = await recordNamed(world, "team");

    assert.deepEqual(
        [configRepositoryAfter.commit, configRepositoryAfter.syncState, configRepositoryAfter.syncMessage],
        [fixedCommit, "ok", ""],
    );
    assert.deepEqual(world.server.liveConfiguration.problems, []);
    assert.notEqual(firstCommit, fixedCommit);
    assert.equal(commitInUse(world), fixedCommit);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aBranchATagOrACommitCanBeChosenAndAChoiceThatIsNotThereIsRefused(world: World): Promise<void> {
    console.log("3. a branch, a tag or a commit can be chosen, and one that is not there is refused");

    const team: ConfigRepositoryRecord = await recordNamed(world, "team");
    const pinnedCommit: string = team.commit;

    await git(world.work, "tag", "v1");
    await git(world.work, "push", "--quiet", "origin", "v1");
    await git(world.work, "checkout", "--quiet", "-b", "dev");
    await git(world.work, "push", "--quiet", "origin", "dev");
    await git(world.work, "checkout", "--quiet", "main");

    // the repository is changed to follow the tag: it stays at that commit however the branch moves
    const onTag: ConfigRepositoryRecord = await configRepositoryChangesModule.update(world.server, ADMIN, team.id, {
        name: "team",
        type: "git",
        location: `file://${world.remote}`,
        ref: "v1",
    });

    assert.deepEqual([onTag.ref, onTag.commit], ["v1", pinnedCommit]);

    const nextCommit: string = await commit(world, "move the branch", async () => {
        await fs.writeFile(path.join(world.work, "NOTES.md"), "not configuration");
    });

    assert.deepEqual((await configRepositoryChangesModule.sync(world.server, ADMIN, team.id)).problems, []);
    assert.equal((await recordNamed(world, "team")).commit, pinnedCommit);

    // a branch, and a commit by its full name, are followed and used as they are
    const onBranch: ConfigRepositoryRecord = await configRepositoryChangesModule.update(world.server, ADMIN, team.id, {
        name: "team",
        type: "git",
        location: `file://${world.remote}`,
        ref: "main",
    });
    const onCommit: ConfigRepositoryRecord = await configRepositoryChangesModule.update(world.server, ADMIN, team.id, {
        name: "team",
        type: "git",
        location: `file://${world.remote}`,
        ref: pinnedCommit,
    });

    assert.equal(onBranch.commit, nextCommit);
    assert.equal(onCommit.commit, pinnedCommit);

    // one that is not there is refused, and nothing is changed
    const toMissingBranch: ConfigRepositoryInput = {
        name: "team",
        type: "git",
        location: `file://${world.remote}`,
        ref: "no-such-branch",
    };
    const refusal: ConfigRepositoryError | null = await rejectionOf(
        configRepositoryChangesModule.update(world.server, ADMIN, team.id, toMissingBranch),
    );

    assert.equal(refusal?.reason, "refused");
    assert.match(refusal?.message ?? "", /The repository has no branch or tag named "no-such-branch"/);

    const unchangedConfigRepository: ConfigRepositoryRecord = await recordNamed(world, "team");

    assert.deepEqual([unchangedConfigRepository.ref, unchangedConfigRepository.commit], [pinnedCommit, pinnedCommit]);

    // back on the default branch for the scenarios that follow
    await configRepositoryChangesModule.update(world.server, ADMIN, team.id, {
        name: "team",
        type: "git",
        location: `file://${world.remote}`,
        ref: "",
    });
    assert.equal((await recordNamed(world, "team")).commit, nextCommit);
    console.log("PASS\n");
}

// =====================================================================================================================
async function whatCannotBeFetchedOrIsNotValidIsRefusedAndLeavesNothingBehind(world: World): Promise<void> {
    console.log("4. what cannot be fetched or is not valid is refused, and nothing is kept for it");

    const changeCountBefore: number = (await configRepositoryChangesModule.list(world.server)).length;
    type AddInput = Partial<ConfigRepositoryInput>;
    const attempt: (input: AddInput) => Promise<ConfigRepositoryError | null> =
        async (input) => rejectionOf(configRepositoryChangesModule.add(world.server, ADMIN, {
            name: "other",
            type: "git",
            location: `file://${world.remote}`,
            ...input,
        }));

    // an address that leads nowhere says what git said, and a repository that makes the same targets again is not valid
    const missingUrl: string = `file://${path.join(world.root, "nowhere.git")}`;
    const nowhere: ConfigRepositoryError | null = await attempt({ location: missingUrl });
    const configRepositoryErrorTwice: ConfigRepositoryError | null = await attempt({});

    assert.equal(nowhere?.reason, "refused");
    assert.match(nowhere?.message ?? "", /The repository could not be read: /);
    assert.equal(configRepositoryErrorTwice?.reason, "refused");
    assert.match(
        configRepositoryErrorTwice?.message ?? "",
        /Adding "other" would make a configuration that is not valid/,
    );
    assert.ok((configRepositoryErrorTwice?.problems.length ?? 0) > 0);
    assert.equal((await configRepositoryChangesModule.list(world.server)).length, changeCountBefore);

    // no folder of what was fetched is left for a repository that was refused
    const mirrors: string[] = await fs.readdir(path.join(world.gitDirectory, "mirrors"));
    const keptConfigRepository: ConfigRepositoryRecord = await recordNamed(world, "team");

    assert.deepEqual(mirrors, [keptConfigRepository.id]);

    // what is not an address of a git repository, or could be taken by git for an option or another program, is refused
    const notAddresses: string[] = [
        "--upload-pack=touch /tmp/x",
        "ext::sh -c touch% /tmp/x",
        "git://example.test/x.git",
        "a b",
    ];

    for (const location of notAddresses) {
        assert.equal((await attempt({ location }))?.reason, "invalid_request", location);
    }

    assert.equal((await attempt({ ref: "--delete" }))?.reason, "invalid_request");
    assert.equal((await attempt({ ref: "a..b" }))?.reason, "invalid_request");

    // a credential fits the address: a key for ssh, a token for https, and nothing for a file on this machine
    const https: string = "https://example.test/x.git";
    const ssh: string = "git@example.test:x/y.git";

    for (const wrong of [
        { credential: "token" as const, token: "x" },
        { location: https, credential: "ssh" as const, sshKey: "k" },
        { location: https, credential: "token" as const },
        { location: ssh, credential: "none" as const },
        { location: ssh, credential: "ssh" as const },
    ]) {
        assert.equal((await attempt(wrong))?.reason, "invalid_request", JSON.stringify(wrong));
    }
    console.log("PASS\n");
}

// =====================================================================================================================
async function repositoriesAreReadAgainOnTheirIntervalAndOnlyWhenDue(world: World): Promise<void> {
    console.log("5. repositories are read again on their interval, and only when it has passed");

    const team: ConfigRepositoryRecord = await recordNamed(world, "team");
    const input = {
        name: "team",
        type: "git" as const,
        location: `file://${world.remote}`,
    };

    // not set to be read again by itself: it is not
    assert.equal(await configRepositoryChangesModule.syncDue(world.server, new Date(Date.now() + 86400000)), 0);

    await configRepositoryChangesModule.update(world.server, ADMIN, team.id, { ...input, pollMinutes: 5 });

    // just read: not due, and due when the interval has passed, and a commit that came meanwhile is then in use
    assert.equal(await configRepositoryChangesModule.syncDue(world.server, new Date()), 0);

    const newestCommit: string = await commit(world, "a commit that comes while the server runs", async () => {
        await fs.writeFile(path.join(world.work, "NOTES.md"), "more notes");
    });

    assert.equal(await configRepositoryChangesModule.syncDue(world.server, new Date(Date.now() + 4 * 60000)), 0);
    assert.equal(await configRepositoryChangesModule.syncDue(world.server, new Date(Date.now() + 6 * 60000)), 1);
    assert.equal((await recordNamed(world, "team")).commit, newestCommit);
    console.log("PASS\n");
}

// =====================================================================================================================
async function whatIsRemovedIsDeletedAndWhatTheServerRunsGitWithIsStrict(world: World): Promise<void> {
    console.log("6. what is removed is deleted, and git runs with none of the machine's settings and no questions");

    // the environment git runs with: none of the machine's settings, no questions, only the protocols that are needed
    const client: GitClient = new GitClient(path.join(world.root, "git-client"));
    const none: Record<string, string> = await client.environmentFor({ kind: "none" });

    assert.deepEqual(
        [none.GIT_TERMINAL_PROMPT, none.GIT_CONFIG_GLOBAL, none.GIT_CONFIG_NOSYSTEM],
        ["0", "/dev/null", "1"],
    );
    assert.equal(none.GIT_ALLOW_PROTOCOL, "file:http:https:ssh");

    // an ssh address is fetched with the key and the trusted machines of the server and nothing of ssh itself
    const sshEnvironment: Record<string, string> = await client.environmentFor({
        kind: "ssh",
        keyFile: "/data/ssh/keys/it's",
        knownHostsFile: "/data/ssh/known_hosts",
    });

    const command: string = sshEnvironment.GIT_SSH_COMMAND ?? "";

    assert.match(command, /^ssh -F \/dev\/null -o BatchMode=yes -o StrictHostKeyChecking=yes /);
    assert.match(command, /-o GlobalKnownHostsFile=\/dev\/null -o UserKnownHostsFile='\/data\/ssh\/known_hosts' /);
    assert.match(command, /-i '\/data\/ssh\/keys\/it'"'"'s' -o IdentitiesOnly=yes/);

    // a token is handed over through a program that prints it when git asks, and is in no argument and no address
    const token: Record<string, string> = await client.environmentFor({ kind: "token", token: "s3cret-token" });
    const askpass: string = token.GIT_ASKPASS ?? "";
    const user: runProcessModule.ProcessResult = await runProcessModule.runProcess(
        askpass,
        ["Username for 'https://github.com': "],
    );
    const password: runProcessModule.ProcessResult = await runProcessModule.runProcess(
        askpass,
        ["Password for 'https://x-access-token@github.com': "],
        { environment: { YARDDOG_GIT_TOKEN: "s3cret-token" } },
    );

    assert.equal(user.stdout.trim(), "x-access-token");
    assert.equal(password.stdout.trim(), "s3cret-token");
    assert.equal(token.YARDDOG_GIT_TOKEN, "s3cret-token");
    assert.equal((await fs.stat(askpass)).mode & 0o077, 0);

    // where an ssh address leads, for trusting the machine
    assert.deepEqual(
        GitClient.sshEndpointOf("git@github.com:org/repo.git"),
        { userName: "git", host: "github.com", port: 22 },
    );
    assert.deepEqual(
        GitClient.sshEndpointOf("ssh://deploy@git.example:2222/srv/repo.git"),
        { userName: "deploy", host: "git.example", port: 2222 },
    );
    assert.equal(GitClient.sshEndpointOf("https://github.com/org/repo.git"), null);

    const addresses: string[] = ["https://x/y", "git@x:y", "ssh://x/y", "/srv/y", "file:///srv/y"];

    assert.deepEqual(addresses.map((url) => GitClient.kindOf(url)), ["https", "ssh", "ssh", "local", "local"]);

    // a removed repository takes what was kept for it along, and a configuration that needs it is not left without it
    const team: ConfigRepositoryRecord = await recordNamed(world, "team");

    await configRepositoryChangesModule.remove(world.server, ADMIN, team.id);
    assert.deepEqual(await fs.readdir(path.join(world.gitDirectory, "mirrors")), []);
    assert.deepEqual(await fs.readdir(path.join(world.gitDirectory, "checkouts")), []);
    assert.deepEqual(world.server.projects.all(), []);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
