import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Command } from "@quantgebra/workdog-config/execution/command.js";
import { SshTarget } from "@quantgebra/workdog-config/targets/ssh-target.js";
import type { TargetJsonType } from "@quantgebra/workdog-config/targets/target.js";
import { SshTargetExecutor } from "@quantgebra/workdog-runtime/workers/ssh-target-executor.js";

// what runs commands on an ssh target
const EXECUTOR: SshTargetExecutor = new SshTargetExecutor();

const sshTargetJson: TargetJsonType = {
    id: crypto.randomUUID(),
    name: "t",
    type: "ssh",
    workDirectory: "/srv/app",
    tags: [],
};

// =====================================================================================================================
// what every ssh and scp call starts with, as the stand-in programs record it, for the ssh directory, the key, and the
// flag and number of the port: the settings of the machine are ignored, nothing is asked, and only the known hosts and
// the key of the server are used
function optionsFor(sshDirectory: string, key: string, portFlag: string, port: number): string {
    return "-F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null "
        + `-o ConnectTimeout=30 -o UserKnownHostsFile="${path.join(sshDirectory, "known_hosts")}" `
        + `-i ${path.join(sshDirectory, "keys", key)} -o IdentitiesOnly=yes ${portFlag} ${port}`;
}

// =====================================================================================================================
// runs the action with an ssh directory of its own that has the keys with the given names, and removes it afterwards
async function withSshDirectory<T>(
    keys: string[],
    action: (sshDirectory: string, stepScriptPath: string) => Promise<T>,
): Promise<T> {
    const sshDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "ssh-directory-test-"));

    try {
        await fs.mkdir(path.join(sshDirectory, "keys"));

        for (const key of keys) {
            await fs.writeFile(path.join(sshDirectory, "keys", key), "private key");
        }

        const stepScriptPath: string = path.join(sshDirectory, "step.sh");

        await fs.writeFile(stepScriptPath, "#!/usr/bin/env bash\necho ok\n");

        return await action(sshDirectory, stepScriptPath);
    }
    finally {
        await fs.rm(sshDirectory, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
// what the stand-in ssh and scp programs recorded: the arguments of every call, and what ssh read on its stdin
type Recording = {
    calls: string[];
    stdin: string;
};

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await scriptFileIsCopiedAndRun();
    await nothingOfTheSshSettingsOfTheMachineIsUsed();
    await relativeWorkDirectoryAndRunFolderAreChecked();
    await connectionFailureIsExplained();
    await theKeyIsTheOneTheTargetNamesOrTheDefaultOne();
    await uploadsAreSentWithScpBeforeTheScriptRuns();
    await unsafeIdentifiersUploadsAndUnmaskedStdoutMirroringArePrevented();

    console.log("All ssh target scenarios passed.");
}

// =====================================================================================================================
// puts stand-in ssh and scp programs first on the PATH, runs the action, and returns what they recorded
async function withStandInSsh(action: () => Promise<void>, exitCode: number = 0): Promise<Recording> {
    let result: Recording;
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "ssh-target-test-"));
    const binDirectory: string = path.join(root, "bin");
    const recordPath: string = path.join(root, "record.txt");
    const originalPath: string | undefined = process.env.PATH;

    try {
        await fs.mkdir(binDirectory);
        await fs.writeFile(
            path.join(binDirectory, "ssh"),
            "#!/usr/bin/env bash\necho \"ssh $*\" >> \"$SSH_TEST_RECORD\"\n"
            + `cat >> "$SSH_TEST_RECORD.stdin"\nexit ${exitCode}\n`,
            { mode: 0o755 },
        );
        await fs.writeFile(
            path.join(binDirectory, "scp"),
            "#!/usr/bin/env bash\necho \"scp $*\" >> \"$SSH_TEST_RECORD\"\n",
            { mode: 0o755 },
        );
        await fs.writeFile(recordPath, "");
        await fs.writeFile(`${recordPath}.stdin`, "");

        process.env.PATH = `${binDirectory}${path.delimiter}${originalPath}`;
        process.env.SSH_TEST_RECORD = recordPath;
        await action();

        result = {
            calls: (await fs.readFile(recordPath, "utf8")).split("\n").filter((line) => line.length > 0),
            stdin: await fs.readFile(`${recordPath}.stdin`, "utf8"),
        };
    }
    finally {
        process.env.PATH = originalPath;
        delete process.env.SSH_TEST_RECORD;
        await fs.rm(root, { recursive: true, force: true });
    }

    return result;
}

// =====================================================================================================================
// runs the command on the target in a run folder, with the stand-in programs, which end with the exit code
async function runOn(
    target: SshTarget,
    command: Command,
    sshDirectory: string,
    runDirectory: string,
    exitCode: number = 0,
): Promise<Recording> {
    return withStandInSsh(() => EXECUTOR.run(target, command, { runDirectory, sshDirectory }), exitCode);
}

// =====================================================================================================================
async function scriptFileIsCopiedAndRun(): Promise<void> {
    console.log("1. a script is copied into the run's folder in the work directory and run through ssh as user@host");

    await withSshDirectory(["default"], async (sshDirectory, stepScriptPath) => {
        const target: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, null);
        const command: Command = new Command("bash", [stepScriptPath], { A: "1" });
        const recording: Recording = await runOn(target, command, sshDirectory, "deploy-1");
        const sshOptions: string = optionsFor(sshDirectory, "default", "-p", 22);
        const scpOptions: string = optionsFor(sshDirectory, "default", "-P", 22);

        assert.deepEqual(recording.calls, [
            `ssh ${sshOptions} deploy@web.example mkdir -p '/srv/app/deploy-1/.workdog/scripts' `
                + "'/srv/app/deploy-1/.workdog/io'",
            `ssh ${sshOptions} deploy@web.example rm -f '/srv/app/deploy-1/.workdog/scripts/step.sh'`,
            `scp ${scpOptions} ${stepScriptPath} `
                + "deploy@web.example:/srv/app/deploy-1/.workdog/scripts/step.sh",
            `ssh ${sshOptions} deploy@web.example bash -s`,
        ]);
        assert.match(recording.stdin, /cd '\/srv\/app\/deploy-1'/);
        assert.match(recording.stdin, /export WORKDOG_WORK_DIR="\$PWD"/);
        assert.match(recording.stdin, /export WORKDOG_TARGET_DIR="\$\(dirname "\$PWD"\)"/);
        assert.match(recording.stdin, /export YARDDOG_WORK_DIR="\$PWD"/);
        assert.match(recording.stdin, /export YARDDOG_TARGET_DIR="\$\(dirname "\$PWD"\)"/);
        assert.match(recording.stdin, /export A='1'/);
        assert.match(recording.stdin, /bash '\.workdog\/scripts\/step\.sh'/);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function nothingOfTheSshSettingsOfTheMachineIsUsed(): Promise<void> {
    console.log("2. the ssh settings of the machine are ignored, and the port is the target's: -p for ssh, -P for scp");

    await withSshDirectory(["default"], async (sshDirectory, stepScriptPath) => {
        const target: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 2222, null);
        const command: Command = new Command("bash", [stepScriptPath], {});
        const recording: Recording = await runOn(target, command, sshDirectory, "r");

        assert.equal(target.resourceId(), "deploy@web.example");
        assert.equal(target.hostSpec(), "[web.example]:2222");
        const sshOptions: string = optionsFor(sshDirectory, "default", "-p", 2222);
        const scpOptions: string = optionsFor(sshDirectory, "default", "-P", 2222);

        assert.equal(
            recording.calls[0],
            `ssh ${sshOptions} deploy@web.example mkdir -p '/srv/app/r/.workdog/scripts' `
                + "'/srv/app/r/.workdog/io'",
        );
        assert.ok(recording.calls[2]?.startsWith(`scp ${scpOptions} ${stepScriptPath}`));

        // none of the places that ssh reads its own settings from is used
        for (const call of recording.calls) {
            assert.ok(call.includes("-F /dev/null"));
            assert.ok(call.includes("GlobalKnownHostsFile=/dev/null"));
            assert.equal(call.includes("~/.ssh"), false);
        }
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function relativeWorkDirectoryAndRunFolderAreChecked(): Promise<void> {
    console.log("3. a relative work directory stays relative to the login home; a run folder is one plain name");

    const relativeTargetJsonType: TargetJsonType = {
        id: crypto.randomUUID(),
        name: "web-1",
        type: "ssh",
        workDirectory: "yarddog-work/web-1",
        tags: [],
    };

    await withSshDirectory(["default"], async (sshDirectory, stepScriptPath) => {
        const target: SshTarget = new SshTarget(relativeTargetJsonType, "deploy", "web", 22, null);
        const command: Command = new Command("bash", [stepScriptPath], {});
        const recording: Recording = await runOn(target, command, sshDirectory, "d1");

        assert.ok(
            recording.calls[0]?.endsWith(
                "deploy@web mkdir -p 'yarddog-work/web-1/d1/.workdog/scripts' "
                + "'yarddog-work/web-1/d1/.workdog/io'",
            ),
        );

        for (const runDirectory of ["", ".", "..", "../escape", "a/b", "a\\b"]) {
            await assert.rejects(
                withStandInSsh(() => EXECUTOR.run(target, command, { runDirectory, sshDirectory })),
                /is not a folder name for a run/,
            );
        }
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function connectionFailureIsExplained(): Promise<void> {
    console.log("4. ssh exit code 255 is reported as a failure to connect or log in, other codes as they are");

    await withSshDirectory(["default"], async (sshDirectory) => {
        const target: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, null);
        const command: Command = new Command("bash", ["/local/step.sh"], {});

        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(target, command, { runDirectory: "r", sshDirectory }), 255),
            /ssh could not connect or log in \(exit code 255\).*known_hosts/,
        );
        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(target, command, { runDirectory: "r", sshDirectory }), 3),
            /ssh exited with code 3\./,
        );
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function theKeyIsTheOneTheTargetNamesOrTheDefaultOne(): Promise<void> {
    console.log("5. the key is the one the target names, or the default one, and there is no other way to log in");

    await withSshDirectory(["default", "payroll"], async (sshDirectory) => {
        const command: Command = new Command("bash", ["/local/step.sh"], {});
        const namedSshTarget: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, "payroll");
        const plainSshTarget: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, null);

        assert.equal(namedSshTarget.credentialName(), "payroll");
        assert.equal(plainSshTarget.credentialName(), "default");

        const firstRecording: Recording = await withStandInSsh(
            () => EXECUTOR.run(namedSshTarget, command, { runDirectory: "r", sshDirectory }),
        );
        const secondRecording: Recording = await withStandInSsh(
            () => EXECUTOR.run(plainSshTarget, command, { runDirectory: "r", sshDirectory }),
        );

        assert.ok(firstRecording.calls[0]?.includes(`-i ${path.join(sshDirectory, "keys", "payroll")} `));
        assert.ok(secondRecording.calls[0]?.includes(`-i ${path.join(sshDirectory, "keys", "default")} `));

        // a key that is not there, or a server with no directory to keep it in, is refused before ssh runs
        const missingSshTarget: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, "gone");

        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(missingSshTarget, command, { runDirectory: "r", sshDirectory })),
            /logs in with the key "gone", which does not exist\. An administrator makes it on the SSH page\./,
        );
        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(namedSshTarget, command, { runDirectory: "r" })),
            /is reached over ssh, but the server has no ssh directory/,
        );
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function uploadsAreSentWithScpBeforeTheScriptRuns(): Promise<void> {
    console.log("6. each upload replaces what is at its place in the run's folder and is sent with scp -r");

    await withSshDirectory(["default"], async (sshDirectory, stepScriptPath) => {
        const target: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, null);
        const command: Command = new Command(
            "bash",
            [stepScriptPath],
            {},
            [],
            [
                {
                    source: "/packages/app/1.0",
                    destination: "local-artifact/app",
                },
            ],
        );
        const recording: Recording = await runOn(target, command, sshDirectory, "deploy-1");
        const sshOptions: string = optionsFor(sshDirectory, "default", "-p", 22);
        const scpOptions: string = optionsFor(sshDirectory, "default", "-P", 22);

        assert.deepEqual(recording.calls, [
            `ssh ${sshOptions} deploy@web.example mkdir -p '/srv/app/deploy-1/.workdog/scripts' `
                + "'/srv/app/deploy-1/.workdog/io'",
            `ssh ${sshOptions} deploy@web.example rm -f '/srv/app/deploy-1/.workdog/scripts/step.sh'`,
            `scp ${scpOptions} ${stepScriptPath} deploy@web.example:/srv/app/deploy-1/.workdog/scripts/step.sh`,
            `ssh ${sshOptions} deploy@web.example rm -rf '/srv/app/deploy-1/local-artifact/app' `
                + "&& mkdir -p '/srv/app/deploy-1/local-artifact'",
            `scp ${scpOptions} -r /packages/app/1.0 deploy@web.example:/srv/app/deploy-1/local-artifact/app`,
            `ssh ${sshOptions} deploy@web.example bash -s`,
        ]);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function unsafeIdentifiersUploadsAndUnmaskedStdoutMirroringArePrevented(): Promise<void> {
    await withSshDirectory(["default"], async (sshDirectory, stepScriptPath) => {
        const validTarget: SshTarget = new SshTarget(sshTargetJson, "deploy", "web.example", 22, null);

        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(
                new SshTarget(sshTargetJson, "-oProxyCommand=evil", "web.example", 22, null),
                new Command("bash", [stepScriptPath], {}),
                { runDirectory: "r", sshDirectory },
            )),
            /invalid SSH user or host/,
        );
        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(
                new SshTarget(sshTargetJson, "deploy", "-oProxyCommand=evil", 22, null),
                new Command("bash", [stepScriptPath], {}),
                { runDirectory: "r", sshDirectory },
            )),
            /invalid SSH user or host/,
        );
        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(
                validTarget,
                new Command("bash", [stepScriptPath], { "BAD=1; id #": "x" }),
                { runDirectory: "r", sshDirectory },
            )),
            /Invalid environment variable name/,
        );
        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(
                validTarget,
                new Command("bash", [stepScriptPath], { LD_PRELOAD: "/tmp/evil.so" }),
                { runDirectory: "r", sshDirectory },
            )),
            /Invalid environment variable name/,
        );
        assert.throws(
            () => new Command(
                "bash",
                [stepScriptPath],
                {},
                [],
                [{ source: "/packages/app/1.0", destination: "../../escape" }],
            ),
            /An upload must go to a path inside the run's folder/,
        );
        await assert.rejects(
            withStandInSsh(() => EXECUTOR.run(
                validTarget,
                new Command(
                    "bash",
                    [stepScriptPath],
                    {},
                    [],
                    [{ source: "/packages/app/1.0", destination: "local-artifact/app;id" }],
                ),
                { runDirectory: "r", sshDirectory },
            )),
            /Unsafe upload destination/,
        );
    });
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
