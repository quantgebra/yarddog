import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { BasicCredentials, CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import {
    OciPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/oci/OciPackageRepository.ts";
import {
    OciComposeStepPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/step/oci-compose/OciComposeStepPlugin.ts";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import { LocalTargetExecutor } from "@quantgebra/yarddog-runtime/automation/targets/LocalTargetExecutor.ts";

const REGISTRY_URL: string = "https://registry.example.com:5443";
const EXPECTED_IMAGE_REFERENCE: string = "registry.example.com:5443/acme/team/storefront-web:v2.4.1";
const COMPOSE_PROJECT_NAME: string = "storefront_prod";
const REGISTRY_PASSWORD: string = "correct horse battery staple";
const COMPOSE_FILE_CONTENT: string = "services:\n  app:\n    image: ${DEPLOYMENT_IMAGE}\n";
const fixtureDirectory: string = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "fixtures");

// =====================================================================================================================
// the environment of one stand-in Docker call; absent variables are recorded as null
type DockerEnvironment = {
    DEPLOYMENT_IMAGE: string | null;
    DEPLOYMENT_REGISTRY: string | null;
    COMPOSE_PROJECT_NAME: string | null;
    DEPLOYMENT_USERNAME: string | null;
    DEPLOYMENT_PASSWORD: string | null;
    DOCKER_CONFIG: string | null;
};

// =====================================================================================================================
// one stand-in Docker invocation, including the uploaded Compose file it could read from its working directory
type DockerCall = {
    args: string[];
    environment: DockerEnvironment;
    stdin: string;
    compose: string;
};

// =====================================================================================================================
// what one complete step execution recorded
type StepExecution = {
    calls: DockerCall[];
    stdout: string;
    stderr: string;
};

// =====================================================================================================================
// the one configured registry credential
class OneCredential implements CredentialSource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public basic(name: string): BasicCredentials | null {
        let result: BasicCredentials | null = null;

        if (name === "registry-login") {
            result = {
                userName: "robot",
                password: REGISTRY_PASSWORD,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public value(): string | null {
        return null;
    }
}

// =====================================================================================================================
// a release that has the given packages, found by their logical names
class PackagesRelease implements ReleaseSubject {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // version label of the release
    public readonly version: string = "R-1";
    // packages of the release
    private readonly packages: ReleasePackage[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(packages: ReleasePackage[]) {
        this.packages = packages;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public packageFor(alias: string): ReleasePackage {
        const result: ReleasePackage | undefined = this.packages.find((item) => item.alias === alias);

        if (result === undefined) {
            throw new Error(`no package ${alias}`);
        }

        return result;
    }
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    await anonymousExecutionSkipsLoginAndRunsCompose();
    await credentialedExecutionUsesPasswordStdinAndMasksLogs();
    await dockerFailureFailsTheStep();

    console.log("All OCI Compose LocalTargetExecutor scenarios passed.");
}

// =====================================================================================================================
// runs the real bundled script with a temporary stand-in Docker first on PATH, and returns its records and step logs
async function runStep(credentialName: string | null = null, shouldFailPull: boolean = false): Promise<StepExecution> {
    let result: StepExecution;
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "oci-compose-local-test-"));
    const originalPath: string | undefined = process.env.PATH;
    const originalRecordPath: string | undefined = process.env.OCI_COMPOSE_TEST_RECORD;
    const originalFailPull: string | undefined = process.env.OCI_COMPOSE_TEST_FAIL_PULL;

    try {
        const projectDirectory: string = path.join(root, "project");
        const binDirectory: string = path.join(root, "bin");
        const recordPath: string = path.join(root, "docker.jsonl");
        const dockerPath: string = path.join(binDirectory, "docker");

        await fs.mkdir(projectDirectory, { recursive: true });
        await fs.mkdir(binDirectory, { recursive: true });
        await fs.writeFile(path.join(projectDirectory, "compose.yaml"), COMPOSE_FILE_CONTENT);
        await fs.copyFile(path.join(fixtureDirectory, "bin", "docker"), dockerPath);
        await fs.chmod(dockerPath, 0o755);
        await fs.writeFile(recordPath, "");

        process.env.PATH = `${binDirectory}${path.delimiter}${originalPath ?? ""}`;
        process.env.OCI_COMPOSE_TEST_RECORD = recordPath;

        if (shouldFailPull) {
            process.env.OCI_COMPOSE_TEST_FAIL_PULL = "1";
        }
        else {
            delete process.env.OCI_COMPOSE_TEST_FAIL_PULL;
        }

        const repository: OciPackageRepository = new OciPackageRepository(
            crypto.randomUUID(),
            "oci",
            REGISTRY_URL,
            ".*",
            credentialName,
        );

        if (credentialName !== null) {
            repository.useCredentials(new OneCredential());
        }

        const release: PackagesRelease = new PackagesRelease([
            {
                alias: "app",
                name: "acme/team/storefront-web",
                packageRepository: repository,
                version: "v2.4.1",
            },
            {
                alias: "worker",
                name: "acme/team/worker",
                packageRepository: repository,
                version: "v9.9.9",
            },
        ]);
        const step: Step<ReleaseSubject> = new OciComposeStepPlugin().createStepFromJson(
            {
                name: "Deploy application",
                targets: {
                    allOf: [],
                    anyOf: [],
                    noneOf: [],
                },
                plugin: "oci-compose",
                instance: {
                    package: "app",
                    composePath: "compose.yaml",
                    projectName: COMPOSE_PROJECT_NAME,
                },
            },
            {
                name: "Fixture process",
                path: path.join(projectDirectory, "process.json"),
            },
        );
        const target: LocalTarget = new LocalTarget({
            id: crypto.randomUUID(),
            name: "local",
            type: "local",
            workDirectory: path.join(root, "work"),
            tags: [],
        });
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: root,
            deploymentId: "run",
            stepRunId: "01-step",
        });
        const command: Command = step.command(release);
        const secretValues: string[] = command.secrets.map((name) => command.env[name] ?? "");

        logWriter.maskSecrets(secretValues);
        await new LocalTargetExecutor().run(
            target,
            command,
            {
                runDirectory: "run-1",
                output: logWriter,
            },
        );

        const recording: string = await fs.readFile(recordPath, "utf8");
        const lines: string[] = recording.split("\n").filter((line) => line.length > 0);
        const calls: DockerCall[] = lines.map((line) => JSON.parse(line) as DockerCall);

        result = {
            calls,
            stdout: await fs.readFile(logWriter.stdoutPath, "utf8"),
            stderr: await fs.readFile(logWriter.stderrPath, "utf8"),
        };
    }
    finally {
        restoreEnvironment("PATH", originalPath);
        restoreEnvironment("OCI_COMPOSE_TEST_RECORD", originalRecordPath);
        restoreEnvironment("OCI_COMPOSE_TEST_FAIL_PULL", originalFailPull);
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    return result;
}

// =====================================================================================================================
function restoreEnvironment(name: string, value: string | undefined): void {
    if (value !== undefined) {
        process.env[name] = value;
    }
    else {
        delete process.env[name];
    }
}

// =====================================================================================================================
function assertComposeCalls(calls: DockerCall[]): void {
    assert.deepEqual(
        calls.map((call) => call.args),
        [
            ["compose", "--project-name", COMPOSE_PROJECT_NAME, "--file", "compose.yaml", "pull"],
            [
                "compose",
                "--project-name",
                COMPOSE_PROJECT_NAME,
                "--file",
                "compose.yaml",
                "up",
                "--detach",
                "--remove-orphans",
            ],
        ],
    );

    for (const call of calls) {
        assert.equal(call.environment.DEPLOYMENT_IMAGE, EXPECTED_IMAGE_REFERENCE);
        assert.equal(call.environment.DEPLOYMENT_REGISTRY, "registry.example.com:5443");
        assert.equal(call.environment.COMPOSE_PROJECT_NAME, COMPOSE_PROJECT_NAME);
        assert.equal(call.compose, COMPOSE_FILE_CONTENT);
    }
}

// =====================================================================================================================
async function anonymousExecutionSkipsLoginAndRunsCompose(): Promise<void> {
    console.log("1. anonymous execution skips Docker login and runs Compose pull and up with the selected image");

    const execution: StepExecution = await runStep();

    assertComposeCalls(execution.calls);

    for (const call of execution.calls) {
        assert.equal(call.environment.DEPLOYMENT_USERNAME, null);
        assert.equal(call.environment.DEPLOYMENT_PASSWORD, null);
        assert.equal(call.stdin, "");
    }

    const dockerConfig: string | null = execution.calls[0]?.environment.DOCKER_CONFIG ?? null;

    assert.ok(dockerConfig !== null);
    assert.equal(execution.calls[1]?.environment.DOCKER_CONFIG, dockerConfig);
    await assert.rejects(fs.access(dockerConfig));
    console.log("PASS\n");
}

// =====================================================================================================================
async function credentialedExecutionUsesPasswordStdinAndMasksLogs(): Promise<void> {
    console.log("2. credentialed execution uses password-stdin without exposing the password in arguments or step logs");

    const execution: StepExecution = await runStep("registry-login");
    const loginCall: DockerCall | undefined = execution.calls[0];

    assert.ok(loginCall !== undefined);
    assert.deepEqual(
        loginCall.args,
        [
            "login",
            "--username",
            "robot",
            "--password-stdin",
            "registry.example.com:5443",
        ],
    );
    assert.equal(loginCall.environment.DEPLOYMENT_USERNAME, "robot");
    assert.equal(loginCall.environment.DEPLOYMENT_PASSWORD, REGISTRY_PASSWORD);
    assert.equal(loginCall.stdin, REGISTRY_PASSWORD);
    assert.equal(loginCall.compose, COMPOSE_FILE_CONTENT);

    const composeCalls: DockerCall[] = execution.calls.slice(1);

    assertComposeCalls(composeCalls);

    const recordedArguments: string = execution.calls.flatMap((call) => call.args).join(" ");
    const logs: string = execution.stdout + execution.stderr;

    assert.equal(recordedArguments.includes(REGISTRY_PASSWORD), false);
    assert.equal(logs.includes(REGISTRY_PASSWORD), false);
    assert.ok(execution.stdout.includes("docker login stdin: ***"));
    console.log("PASS\n");
}

// =====================================================================================================================
async function dockerFailureFailsTheStep(): Promise<void> {
    console.log("3. a nonzero stand-in Docker status propagates as a failed step command");

    await assert.rejects(runStep(null, true), /exited with code 23/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
