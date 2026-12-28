import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigTool } from "@quantgebra/yarddog-config-tool/ConfigTool.ts";
import * as listJsonFilesModule from "@quantgebra/yarddog-config/tests/support/ListJsonFiles.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

// =====================================================================================================================
// what a run of the tool printed, line by line, and how it ended
type ToolRun = {
    info: string[];
    errors: string[];
    exitCode: number;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "config-tool-test-"));

    try {
        await validConfigurationIsReported(root);
        await everyProblemIsReportedWithShortPaths(root);
        await assignIdsFillsOnlyMissingIdsAndKeepsLayout(root);
        await copiedFileNeedsANewId(root);
        await renameChangesTheThingAndEveryReferenceToIt(root);
        await renameRefusesWhatItCannotDoWithoutChangingAnything(root);
        await severalConfigRepositoriesAreOneConfiguration(root);
        await actionsAndActionRepositoriesAreAssignedValidatedFetchedAndRenamed(root);
        await commandsAreCheckedAndHelpIsShown();
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }

    console.log("All config tool scenarios passed.");
}

// =====================================================================================================================
async function runTool(args: string[]): Promise<ToolRun> {
    const info: string[] = [];
    const errors: string[] = [];
    const tool: ConfigTool = new ConfigTool(
        pathsModule.PLUGINS_DIRECTORY,
        {
            info: (line: string) => info.push(line),
            error: (line: string) => errors.push(line),
        },
    );
    const exitCode: number = await tool.run(args);

    return {
        info,
        errors,
        exitCode,
    };
}

// =====================================================================================================================
// makes a copy of the complete fixture configuration under the given folder, to be changed by a scenario
async function copyOfTheConfiguration(root: string, name: string): Promise<string> {
    const result: string = path.join(root, name);

    await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, result, { recursive: true });

    return result;
}

// =====================================================================================================================
async function validConfigurationIsReported(root: string): Promise<void> {
    console.log("1. a valid configuration is reported with how much of each thing it holds, and exits 0");

    const directory: string = await copyOfTheConfiguration(root, "valid");
    const run: ToolRun = await runTool(["validate", directory]);

    assert.equal(run.exitCode, 0);
    assert.deepEqual(run.errors, []);
    assert.match(
        run.info.join("\n"),
        new RegExp(
            "is valid: 3 target\\(s\\), 1 package repositor\\(ies\\), 2 process\\(es\\), "
            + "3 environment\\(s\\), 2 pipeline\\(s\\), 1 project\\(s\\)\\.",
        ),
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function everyProblemIsReportedWithShortPaths(root: string): Promise<void> {
    console.log("2. a configuration with problems exits 1 and names every problem, with paths inside the directory");

    const directory: string = await copyOfTheConfiguration(root, "broken");

    // two targets with one name, which also leaves the environments and projects unchecked
    await fs.rm(path.join(directory, "targets"), { recursive: true });
    await fs.cp(path.join(pathsModule.FIXTURES_DIRECTORY, "targets-duplicate"), path.join(directory, "targets"), {
        recursive: true,
    });
    const run: ToolRun = await runTool(["validate", directory]);
    const errors: string = run.errors.join("\n");

    assert.equal(run.exitCode, 1);
    assert.match(
        errors,
        /error: targets: Target name "same" is used by both targets[\\/]a\.target\.json and targets[\\/]b\.target/,
    );
    assert.match(errors, /error: environments: not checked, because the targets could not be read\./);
    assert.match(errors, /error: projects: not checked, because the environments could not be read\./);
    assert.match(errors, /is not valid: 3 problem\(s\)\./);
    assert.equal(errors.includes(directory + path.sep), false);
    console.log("PASS\n");
}

// =====================================================================================================================
// the contents of every json file under a folder, by path relative to it
async function contentsOf(directory: string): Promise<Map<string, string>> {
    const result: Map<string, string> = new Map();

    for (const file of await listJsonFilesModule.listJsonFiles(directory)) {
        result.set(path.relative(directory, file), await fs.readFile(file, "utf8"));
    }

    return result;
}

// =====================================================================================================================
async function assignIdsFillsOnlyMissingIdsAndKeepsLayout(root: string): Promise<void> {
    console.log("3. assign-ids fills only missing ids, changes nothing else, and --check writes nothing");

    const directory: string = await copyOfTheConfiguration(root, "without-ids");
    const web: string = path.join(directory, "targets", "web-1.target.json");
    const dev: string = path.join(directory, "environments", "dev.environment.json");
    const project: string = path.join(directory, "projects", "fixture-project", "fixture-project.project.json");
    const hello: string = path.join(directory, "processes", "hello.process.json");
    const deploy: string = path.join(directory, "projects", "fixture-project", "processes", "deploy.process.json");

    // take the ids out of five files: ids removed, one emptied, and a project and a process of each kind
    await fs.writeFile(web, (await fs.readFile(web, "utf8")).replace(/ {2}"id": "[^"]*",\n/, ""));
    await fs.writeFile(dev, (await fs.readFile(dev, "utf8")).replace(/"id": "[^"]*"/, '"id": ""'));
    await fs.writeFile(project, (await fs.readFile(project, "utf8")).replace(/ {2}"id": "[^"]*",\n/, ""));
    await fs.writeFile(hello, (await fs.readFile(hello, "utf8")).replace(/ {2}"id": "[^"]*",\n/, ""));
    await fs.writeFile(deploy, (await fs.readFile(deploy, "utf8")).replace(/ {2}"id": "[^"]*",\n/, ""));

    const contentsBefore: Map<string, string> = await contentsOf(directory);
    const checkedToolRun: ToolRun = await runTool(["assign-ids", directory, "--check"]);

    assert.equal(checkedToolRun.exitCode, 1);
    assert.deepEqual(
        checkedToolRun.errors.sort(),
        [
            `no id: environments${path.sep}dev.environment.json`,
            `no id: processes${path.sep}hello.process.json`,
            `no id: projects${path.sep}fixture-project${path.sep}fixture-project.project.json`,
            `no id: projects${path.sep}fixture-project${path.sep}processes${path.sep}deploy.process.json`,
            `no id: targets${path.sep}web-1.target.json`,
        ],
    );
    assert.deepEqual(await contentsOf(directory), contentsBefore);
    assert.equal((await runTool(["validate", directory])).exitCode, 1);

    const assignedToolRun: ToolRun = await runTool(["assign-ids", directory]);

    assert.equal(assignedToolRun.exitCode, 0);
    assert.equal(assignedToolRun.info.length, 5);

    const contentsAfter: Map<string, string> = await contentsOf(directory);
    const withoutIdLine: (text: string) => string = (text: string) => text.replace(/^\s*"id": "[^"]*",?\n/m, "");
    const changedFiles: string[] = [...contentsAfter.keys()].filter(
        (file) => contentsAfter.get(file) !== contentsBefore.get(file),
    );

    // exactly the five files changed, and the only difference in each is its id
    assert.equal(changedFiles.length, 5);

    for (const file of contentsAfter.keys()) {
        assert.equal(withoutIdLine(contentsAfter.get(file) ?? ""), withoutIdLine(contentsBefore.get(file) ?? ""), file);
    }

    assert.equal(contentsAfter.get(path.join("targets", "web-1.target.json"))?.startsWith('{\n  "id": "'), true);
    assert.equal((await runTool(["validate", directory])).exitCode, 0);

    // a second run finds nothing to do and changes nothing
    const toolRunAgain: ToolRun = await runTool(["assign-ids", directory]);

    assert.equal(toolRunAgain.exitCode, 0);
    assert.deepEqual(
        toolRunAgain.info,
        ["Every target, package repository, process, environment, pipeline and project has an id."],
    );
    assert.deepEqual(await contentsOf(directory), contentsAfter);
    console.log("PASS\n");
}

// =====================================================================================================================
async function copiedFileNeedsANewId(root: string): Promise<void> {
    console.log("4. a target copied with its id is refused, and regenerate-id gives the copy an id of its own");

    const directory: string = await copyOfTheConfiguration(root, "copied");
    const copy: string = path.join(directory, "targets", "web-2.target.json");
    const originalText: string = await fs.readFile(path.join(directory, "targets", "web-1.target.json"), "utf8");

    await fs.writeFile(copy, originalText.replace('"name": "web-1"', '"name": "web-2"'));

    const refusedToolRun: ToolRun = await runTool(["validate", directory]);

    assert.equal(refusedToolRun.exitCode, 1);
    assert.match(refusedToolRun.errors.join("\n"), /Target id a0000000-0000-4000-8000-000000000001 is used by both /);

    const regeneratedToolRun: ToolRun = await runTool(["regenerate-id", copy]);

    assert.equal(regeneratedToolRun.exitCode, 0);
    assert.equal((await runTool(["validate", directory])).exitCode, 0);
    assert.equal(await fs.readFile(path.join(directory, "targets", "web-1.target.json"), "utf8"), originalText);
    console.log("PASS\n");
}

// =====================================================================================================================
async function renameChangesTheThingAndEveryReferenceToIt(root: string): Promise<void> {
    console.log("5. rename changes a target, package repository, process, environment or pipeline, and its references");

    const directory: string = await copyOfTheConfiguration(root, "renamed");
    const contentsBefore: Map<string, string> = await contentsOf(directory);
    const renamedTarget: ToolRun = await runTool(["rename", "target", "web-1", "web-one", directory]);

    assert.equal(renamedTarget.exitCode, 0);
    assert.deepEqual(
        renamedTarget.info.sort(),
        [
            `changed environments${path.sep}dev.environment.json`,
            `changed environments${path.sep}prod.environment.json`,
            `changed targets${path.sep}web-1.target.json`,
        ],
    );

    const renamedPackageRepository: ToolRun = await runTool(
        ["rename", "package-repository", "artifacts", "packrat-main", directory],
    );

    assert.equal(renamedPackageRepository.exitCode, 0);
    assert.deepEqual(
        renamedPackageRepository.info.sort(),
        [
            `changed package-repositories${path.sep}artifacts.package-repository.json`,
            `changed projects${path.sep}fixture-project${path.sep}fixture-project.project.json`,
        ],
    );

    const renamedProcess: ToolRun = await runTool(
        ["rename", "process", "Fixture process", "Deploy fixture", directory],
    );

    assert.equal(renamedProcess.exitCode, 0);
    assert.deepEqual(
        renamedProcess.info.sort(),
        [
            `changed projects${path.sep}fixture-project${path.sep}fixture-project.project.json`,
            `changed projects${path.sep}fixture-project${path.sep}processes${path.sep}deploy.process.json`,
        ],
    );

    const renamedEnvironment: ToolRun = await runTool(["rename", "environment", "Dev", "Development", directory]);

    assert.equal(renamedEnvironment.exitCode, 0);
    assert.deepEqual(
        renamedEnvironment.info.sort(),
        [
            `changed environments${path.sep}dev.environment.json`,
            `changed projects${path.sep}fixture-project${path.sep}fixture-project.project.json`,
        ],
    );

    const renamedPipeline: ToolRun = await runTool(["rename", "pipeline", "standard", "regular", directory]);

    assert.equal(renamedPipeline.exitCode, 0);
    assert.deepEqual(
        renamedPipeline.info.sort(),
        [
            `changed pipelines${path.sep}standard.pipeline.json`,
            `changed projects${path.sep}fixture-project${path.sep}fixture-project.project.json`,
        ],
    );

    // the only differences from before are the names, so layout and everything else is as it was written
    const contentsAfter: Map<string, string> = await contentsOf(directory);
    const changedFiles: string[] = [...contentsAfter.keys()].filter(
        (file) => contentsAfter.get(file) !== contentsBefore.get(file),
    );

    assert.equal(changedFiles.length, 7);
    assert.equal(
        contentsAfter.get(path.join("targets", "web-1.target.json")),
        contentsBefore.get(path.join("targets", "web-1.target.json"))?.replace('"name": "web-1"', '"name": "web-one"'),
    );
    assert.match(contentsAfter.get(path.join("environments", "dev.environment.json")) ?? "", /"web-one"/);
    assert.doesNotMatch(contentsAfter.get(path.join("environments", "dev.environment.json")) ?? "", /"web-1"/);
    assert.match(
        contentsAfter.get(path.join("projects", "fixture-project", "fixture-project.project.json")) ?? "",
        /"packageRepository": "packrat-main"[\s\S]*"deploy": "Deploy fixture"/,
    );
    assert.equal((await runTool(["validate", directory])).exitCode, 0);
    console.log("PASS\n");
}

// =====================================================================================================================
async function renameRefusesWhatItCannotDoWithoutChangingAnything(root: string): Promise<void> {
    console.log("6. rename refuses a name that is not there or is taken, writes nothing, and checks its arguments");

    const directory: string = await copyOfTheConfiguration(root, "not-renamed");
    const contentsBefore: Map<string, string> = await contentsOf(directory);
    const unknownToolRun: ToolRun = await runTool(["rename", "target", "no-such-target", "x", directory]);
    const takenToolRun: ToolRun = await runTool(["rename", "target", "web-1", "db-1", directory]);
    const emptyToolRun: ToolRun = await runTool(["rename", "package-repository", "artifacts", "  ", directory]);
    const badKind: ToolRun = await runTool(["rename", "project", "a", "b", directory]);
    const tooFew: ToolRun = await runTool(["rename", "target", "web-1"]);

    assert.equal(unknownToolRun.exitCode, 1);
    assert.match(unknownToolRun.errors.join("\n"), /There is no target named "no-such-target"\./);
    assert.equal(takenToolRun.exitCode, 1);
    assert.match(takenToolRun.errors.join("\n"), /There is already a target named "db-1"/);
    assert.equal(emptyToolRun.exitCode, 1);
    assert.match(emptyToolRun.errors.join("\n"), /The new name must not be empty\./);
    assert.equal(badKind.exitCode, 2);
    assert.equal(tooFew.exitCode, 2);
    assert.deepEqual(await contentsOf(directory), contentsBefore);
    console.log("PASS\n");
}

// =====================================================================================================================
async function severalConfigRepositoriesAreOneConfiguration(root: string): Promise<void> {
    console.log("7. a file that lists config repositories stands for all of them, to validate and rename in");

    const folder: string = path.join(root, "two-repositories");
    const sharedFolder: string = path.join(folder, "shared");
    const team: string = path.join(folder, "team");
    const list: string = path.join(folder, "config-repositories.json");

    await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, sharedFolder, { recursive: true });
    await fs.mkdir(team, { recursive: true });
    await fs.rename(path.join(sharedFolder, "projects"), path.join(team, "projects"));
    await fs.writeFile(
        list,
        JSON.stringify({
            repositories: [
                {
                    name: "shared",
                    type: "directory",
                    path: "shared",
                },
                {
                    name: "team",
                    type: "directory",
                    path: "team",
                },
            ],
        }),
    );

    const validatedToolRun: ToolRun = await runTool(["validate", list]);

    assert.equal(validatedToolRun.exitCode, 0);
    assert.match(
        validatedToolRun.info.join("\n"),
        /is valid: 3 target\(s\), 1 package repositor\(ies\), 2 process\(es\)/,
    );

    // renaming a pipeline in the shared repository changes the project that names it in the team's
    const renamedToolRun: ToolRun = await runTool(["rename", "pipeline", "standard", "regular", list]);

    assert.equal(renamedToolRun.exitCode, 0);
    assert.deepEqual(
        renamedToolRun.info.sort(),
        [
            `changed shared${path.sep}pipelines${path.sep}standard.pipeline.json`,
            `changed team${path.sep}projects${path.sep}fixture-project${path.sep}fixture-project.project.json`,
        ],
    );
    assert.equal((await runTool(["validate", list])).exitCode, 0);

    const brokenToolRun: ToolRun = await runTool(["validate", path.join(folder, "nothing.json")]);

    assert.equal(brokenToolRun.exitCode, 1);
    console.log("PASS\n");
}

// =====================================================================================================================
async function actionsAndActionRepositoriesAreAssignedValidatedFetchedAndRenamed(root: string): Promise<void> {
    console.log("8. actions and action repositories get ids, validate with --fetch-actions, and rename cleanly");

    const directory: string = await copyOfTheConfiguration(root, "with-actions");
    const externalActionsRoot: string = path.join(root, "external-actions-repo");

    await fs.mkdir(path.join(externalActionsRoot, "actions", "notify"), { recursive: true });
    await fs.writeFile(
        path.join(externalActionsRoot, "actions", "notify", "notify.action.json"),
        JSON.stringify(
            {
                id: crypto.randomUUID(),
                name: "notify-chat",
                inputs: {
                    channel: {
                        type: "string",
                        isRequired: true,
                    },
                },
                outputs: ["message_id"],
                run: {
                    shell: "bash",
                    scriptPath: "notify.sh",
                },
            },
            null,
            2,
        ),
    );
    await fs.writeFile(
        path.join(externalActionsRoot, "actions", "notify", "notify.sh"),
        "#!/usr/bin/env bash\necho \"message_id=1\" >> \"$STEP_OUTPUT\"\n",
    );

    await fs.mkdir(path.join(directory, "action-repositories"), { recursive: true });
    await fs.writeFile(
        path.join(directory, "action-repositories", "shared-actions.action-repository.json"),
        JSON.stringify(
            {
                name: "shared-actions",
                type: "directory",
                path: externalActionsRoot,
            },
            null,
            2,
        ),
    );

    await fs.mkdir(path.join(directory, "actions", "smoke"), { recursive: true });
    await fs.writeFile(
        path.join(directory, "actions", "smoke", "smoke.action.json"),
        JSON.stringify(
            {
                name: "smoke-check",
                inputs: {
                    endpoint: {
                        type: "string",
                        isRequired: true,
                    },
                },
                outputs: ["smoke_status"],
                run: {
                    shell: "bash",
                    scriptPath: "smoke.sh",
                },
            },
            null,
            2,
        ),
    );
    await fs.writeFile(
        path.join(directory, "actions", "smoke", "smoke.sh"),
        "#!/usr/bin/env bash\necho \"smoke_status=ok\" >> \"$STEP_OUTPUT\"\n",
    );

    await fs.writeFile(
        path.join(directory, "targets", "worker-1.target.json"),
        JSON.stringify(
            {
                name: "worker-1",
                type: "worker",
                workDirectory: "workdog-work",
                tags: ["worker"],
                instance: {
                    maximumConcurrency: 2,
                },
            },
            null,
            2,
        ),
    );

    const processPath: string = path.join(directory, "processes", "action-deploy.process.json");

    await fs.writeFile(
        processPath,
        JSON.stringify(
            {
                name: "Action deploy",
                steps: [
                    {
                        name: "Run local smoke",
                        plugin: "quantgebra.step.action.ActionStepPlugin",
                        instance: {
                            action: "smoke-check",
                            with: {
                                endpoint: "https://app.example/health",
                            },
                        },
                    },
                    {
                        name: "Notify external chat",
                        plugin: "quantgebra.step.action.ActionStepPlugin",
                        instance: {
                            repository: "shared-actions",
                            action: "notify-chat",
                            with: {
                                channel: "#releases",
                            },
                        },
                    },
                ],
            },
            null,
            2,
        ),
    );

    const assignedRun: ToolRun = await runTool(["assign-ids", directory]);

    assert.equal(assignedRun.exitCode, 0);
    assert.equal(assignedRun.info.length, 4);
    assert.match(
        assignedRun.info.join("\n"),
        /gave an id to action-repositories[\\/]shared-actions\.action-repository\.json/,
    );
    assert.match(
        assignedRun.info.join("\n"),
        /gave an id to actions[\\/]smoke[\\/]smoke\.action\.json/,
    );

    const fetchedValidRun: ToolRun = await runTool(["validate", "--fetch-actions", directory]);

    assert.equal(fetchedValidRun.exitCode, 0);
    assert.match(
        fetchedValidRun.info.join("\n"),
        /4 target\(s\), 1 package repositor\(ies\), 1 action repositor\(ies\), 1 action\(s\), 3 process\(es\)/,
    );

    const renamedLocalActionRun: ToolRun = await runTool([
        "rename",
        "action",
        "smoke-check",
        "verify-endpoint",
        directory,
    ]);

    assert.equal(renamedLocalActionRun.exitCode, 0);

    const renamedRepoRun: ToolRun = await runTool([
        "rename",
        "action-repository",
        "shared-actions",
        "company-actions",
        directory,
    ]);

    assert.equal(renamedRepoRun.exitCode, 0);

    const updatedProcessText: string = await fs.readFile(processPath, "utf8");

    assert.match(updatedProcessText, /"action": "verify-endpoint"/);
    assert.match(updatedProcessText, /"repository": "company-actions"/);
    assert.match(updatedProcessText, /"action": "notify-chat"/);

    // with --fetch-actions, an undeclared input on the external action is caught during offline validation
    await fs.writeFile(
        processPath,
        updatedProcessText.replace("\"channel\": \"#releases\"", "\"unknownInput\": \"bad\""),
    );

    const invalidFetchedRun: ToolRun = await runTool(["validate", "--fetch-actions", directory]);

    assert.equal(invalidFetchedRun.exitCode, 1);
    assert.match(invalidFetchedRun.errors.join("\n"), /notify-chat/);
    console.log("PASS\n");
}

// =====================================================================================================================
async function commandsAreCheckedAndHelpIsShown(): Promise<void> {
    console.log("8. help shows the usage and exits 0; an unknown command or option shows it as an error and exits 2");

    const help: ToolRun = await runTool(["help"]);
    const bareToolRun: ToolRun = await runTool([]);
    const unknownToolRun: ToolRun = await runTool(["frobnicate"]);
    const badOption: ToolRun = await runTool(["validate", "--fast"]);
    const noFile: ToolRun = await runTool(["regenerate-id"]);

    assert.equal(help.exitCode, 0);
    assert.match(help.info.join("\n"), /Usage: config-tool <command>/);
    assert.equal(bareToolRun.exitCode, 0);

    for (const run of [unknownToolRun, badOption, noFile]) {
        assert.equal(run.exitCode, 2);
        assert.match(run.errors.join("\n"), /Usage: config-tool <command>/);
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
