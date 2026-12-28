import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import * as zlib from "node:zlib";
import type { ResolvedActionBundle } from "@quantgebra/workdog-config/actions/action-reference.js";
import type { Step, StepOwner } from "@quantgebra/workdog-config/automation/step.js";
import type { Command } from "@quantgebra/workdog-config/execution/command.js";
import type {
    BasicCredentials,
    CredentialSource,
} from "@quantgebra/workdog-config/execution/credential-source.js";
import { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/packages/ReleaseSubject.ts";
import {
    MavenGetRepoArtifactsStepPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/step/maven-get-repo-artifacts/MavenGetRepoArtifactsStepPlugin.ts";
import {
    MavenPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/maven/MavenPackageRepository.ts";

// =====================================================================================================================
// fixture process owner attached to steps created in behavior tests
const OWNER: StepOwner = {
    name: "Fixture process",
    path: path.join("fixtures", "process.json"),
};

// =====================================================================================================================
// one entry inside a stored test ZIP archive, optionally marked as a Unix symbolic link
type ZipArchiveEntry = {
    name: string;
    content: string;
    isSymlink: boolean;
};

// =====================================================================================================================
// exit outcome captured when running step.sh as a child process
type ScriptRunOutcome = {
    exitCode: number;
    stdout: string;
    stderr: string;
};

// =====================================================================================================================
// the one credential held by the test server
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

        if (name === "artifacts") {
            result = {
                userName: "packrat",
                password: "secret",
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
    // fixture release version label
    public readonly version: string = "R-1";
    public readonly credentialSource: CredentialSource | null = null;
    public readonly subjectVariables: Readonly<Record<string, string>> = {};
    public readonly priorOutputs: Readonly<Record<string, string>> = {};
    // packages belonging to the fixture release
    private readonly packages: ReleasePackage[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(packages: ReleasePackage[]) {
        this.packages = packages;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resolveAction(): ResolvedActionBundle {
        throw new Error("unused in package step test");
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
// a non-Maven package repository used to check repository type validation
class OtherPackageRepository extends PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
}

test("step names the package it downloads", stepNamesThePackageItDownloads);
test("step downloads and verifies the package it names", stepDownloadsAndVerifiesThePackageItNames);
test(
    "step passes pinned EXPECTED_PACKAGE_SHA256 when digest is present and refuses malformed digests",
    stepPassesPinnedSha256AndRefusesMalformedDigests,
);
test("step refuses a package repository that is not Maven", stepRefusesAPackageRepositoryThatIsNotMaven);
test(
    "step.sh verifies pinned digest without downloading checksum sidecar and rejects mismatches",
    stepScriptVerifiesPinnedDigestAndRejectsMismatches,
);
test(
    "step.sh rejects symbolic links and unsafe traversal paths before extracting any file",
    stepScriptRejectsSymlinkAndUnsafePathsBeforeExtraction,
);

// =====================================================================================================================
function createStep(instance: Record<string, unknown>): Step<ReleaseSubject> {
    const plugin: MavenGetRepoArtifactsStepPlugin = new MavenGetRepoArtifactsStepPlugin();
    const result: Step<ReleaseSubject> = plugin.createStepFromJson(
        {
            name: "Get application",
            targets: {
                allOf: [],
                anyOf: [],
                noneOf: [],
            },
            plugin: "maven-get-repo-artifacts",
            instance,
        },
        OWNER,
    );

    return result;
}

// =====================================================================================================================
function newMavenRepository(): MavenPackageRepository {
    const result: MavenPackageRepository = new MavenPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        "artifacts",
        "https://packrat.example/maven/releases",
        "artifacts",
    );
    result.useCredentials(new OneCredential());

    return result;
}

// =====================================================================================================================
function stepNamesThePackageItDownloads(): void {
    assert.deepEqual(createStep({ package: "application" }).packageAliases(), ["application"]);
    assert.throws(() => createStep({}), /package/);
    assert.throws(
        () => createStep({
            package: "application",
            other: 1,
        }),
        /other/,
    );
}

// =====================================================================================================================
function stepDownloadsAndVerifiesThePackageItNames(): void {
    const repository: MavenPackageRepository = newMavenRepository();
    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: repository,
            version: "5.0-build-57",
        },
    ]);
    const command: Command = createStep({ package: "application" }).command(release);

    assert.equal(command.env.PACKAGE_ID, "com.example:orders-service");
    assert.equal(command.env.PACKAGE_VERSION, "5.0-build-57");
    assert.equal(
        command.env.PACKAGE_ARTIFACT_URL,
        repository.packageUrl("com.example:orders-service", "5.0-build-57"),
    );
    assert.equal(
        command.env.PACKAGE_CHECKSUM_URL,
        repository.checksumUrl("com.example:orders-service", "5.0-build-57"),
    );
    assert.equal("EXPECTED_PACKAGE_SHA256" in command.env, false);
    assert.equal(command.env.ARTIFACT_OUTPUT_PATH, path.join("local-artifact", "application"));
    assert.equal(command.env.DOWNLOAD_USERNAME, "packrat");
    assert.equal(command.env.DOWNLOAD_PASSWORD, "secret");
    assert.deepEqual(command.secrets, ["DOWNLOAD_PASSWORD"]);
    assert.throws(() => createStep({ package: "nope" }).command(release), /no package nope/);
}

// =====================================================================================================================
function stepPassesPinnedSha256AndRefusesMalformedDigests(): void {
    const repository: MavenPackageRepository = newMavenRepository();
    const upperHex: string = "ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789";
    const pinnedRelease: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: repository,
            version: "5.0-build-57",
            digest: `SHA256:${upperHex}`,
        },
    ]);
    const pinnedCommand: Command = createStep({ package: "application" }).command(pinnedRelease);
    assert.equal(pinnedCommand.env.EXPECTED_PACKAGE_SHA256, upperHex.toLowerCase());

    const unpinnedRelease: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: repository,
            version: "5.0-build-57",
            digest: null,
        },
    ]);
    const unpinnedCommand: Command = createStep({ package: "application" }).command(unpinnedRelease);
    assert.equal("EXPECTED_PACKAGE_SHA256" in unpinnedCommand.env, false);

    const malformedRelease: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: repository,
            version: "5.0-build-57",
            digest: "sha256:not-64-hex",
        },
    ]);
    assert.throws(
        () => createStep({ package: "application" }).command(malformedRelease),
        /invalid SHA-256 digest/,
    );
}

// =====================================================================================================================
function stepRefusesAPackageRepositoryThatIsNotMaven(): void {
    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: new OtherPackageRepository("id", "elsewhere"),
            version: "5.0-build-57",
        },
    ]);

    assert.throws(
        () => createStep({ package: "application" }).command(release),
        /Package repository elsewhere is not a Maven package repository\./,
    );
}

// =====================================================================================================================
async function stepScriptVerifiesPinnedDigestAndRejectsMismatches(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-maven-step-"));

    try {
        const archiveBuffer: Buffer = buildStoredZip([
            {
                name: "bin/run.txt",
                content: "hello from maven zip",
                isSymlink: false,
            },
        ]);
        const archivePath: string = path.join(tempRoot, "artifact.zip");
        await fs.writeFile(archivePath, archiveBuffer);
        const actualHex: string = crypto.createHash("sha256").update(archiveBuffer).digest("hex");
        const outputDirectory: string = path.join(tempRoot, "extracted-ok");

        const okOutcome: ScriptRunOutcome = await runStepScript({
            PACKAGE_ARTIFACT_URL: url.pathToFileURL(archivePath).toString(),
            PACKAGE_CHECKSUM_URL: url.pathToFileURL(path.join(tempRoot, "missing.sha256")).toString(),
            EXPECTED_PACKAGE_SHA256: actualHex.toUpperCase(),
            ARTIFACT_OUTPUT_PATH: outputDirectory,
            DOWNLOAD_USERNAME: "packrat",
            DOWNLOAD_PASSWORD: "secret",
        });
        assert.equal(okOutcome.exitCode, 0, okOutcome.stderr);
        const extractedText: string = await fs.readFile(path.join(outputDirectory, "bin", "run.txt"), "utf8");
        assert.equal(extractedText, "hello from maven zip");

        const mismatchDirectory: string = path.join(tempRoot, "extracted-mismatch");
        const mismatchOutcome: ScriptRunOutcome = await runStepScript({
            PACKAGE_ARTIFACT_URL: url.pathToFileURL(archivePath).toString(),
            PACKAGE_CHECKSUM_URL: url.pathToFileURL(path.join(tempRoot, "missing.sha256")).toString(),
            EXPECTED_PACKAGE_SHA256: "0".repeat(64),
            ARTIFACT_OUTPUT_PATH: mismatchDirectory,
            DOWNLOAD_USERNAME: "packrat",
            DOWNLOAD_PASSWORD: "secret",
        });
        assert.notEqual(mismatchOutcome.exitCode, 0);
        assert.match(mismatchOutcome.stderr, /SHA-256 mismatch/);
        assert.equal(await doesPathExist(path.join(mismatchDirectory, "bin", "run.txt")), false);
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
async function stepScriptRejectsSymlinkAndUnsafePathsBeforeExtraction(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-maven-zipguard-"));

    try {
        const symlinkZip: Buffer = buildStoredZip([
            {
                name: "safe.txt",
                content: "should not be extracted",
                isSymlink: false,
            },
            {
                name: "evil-link",
                content: "/etc/passwd",
                isSymlink: true,
            },
        ]);
        const symlinkZipPath: string = path.join(tempRoot, "symlink.zip");
        await fs.writeFile(symlinkZipPath, symlinkZip);
        const symlinkHex: string = crypto.createHash("sha256").update(symlinkZip).digest("hex");
        const symlinkOutput: string = path.join(tempRoot, "out-symlink");

        const symlinkOutcome: ScriptRunOutcome = await runStepScript({
            PACKAGE_ARTIFACT_URL: url.pathToFileURL(symlinkZipPath).toString(),
            PACKAGE_CHECKSUM_URL: url.pathToFileURL(path.join(tempRoot, "unused.sha256")).toString(),
            EXPECTED_PACKAGE_SHA256: symlinkHex,
            ARTIFACT_OUTPUT_PATH: symlinkOutput,
            DOWNLOAD_USERNAME: "packrat",
            DOWNLOAD_PASSWORD: "secret",
        });
        assert.notEqual(symlinkOutcome.exitCode, 0);
        assert.match(symlinkOutcome.stderr, /Archive contains a symbolic link entry, refusing to extract\./);
        assert.equal(await doesPathExist(path.join(symlinkOutput, "safe.txt")), false);
        assert.equal(await doesPathExist(path.join(symlinkOutput, "evil-link")), false);

        const traversalZip: Buffer = buildStoredZip([
            {
                name: "safe.txt",
                content: "should not be extracted",
                isSymlink: false,
            },
            {
                name: "../escaped.txt",
                content: "escaped",
                isSymlink: false,
            },
        ]);
        const traversalZipPath: string = path.join(tempRoot, "traversal.zip");
        await fs.writeFile(traversalZipPath, traversalZip);
        const traversalHex: string = crypto.createHash("sha256").update(traversalZip).digest("hex");
        const traversalOutput: string = path.join(tempRoot, "nested", "out-traversal");

        const traversalOutcome: ScriptRunOutcome = await runStepScript({
            PACKAGE_ARTIFACT_URL: url.pathToFileURL(traversalZipPath).toString(),
            PACKAGE_CHECKSUM_URL: url.pathToFileURL(path.join(tempRoot, "unused.sha256")).toString(),
            EXPECTED_PACKAGE_SHA256: traversalHex,
            ARTIFACT_OUTPUT_PATH: traversalOutput,
            DOWNLOAD_USERNAME: "packrat",
            DOWNLOAD_PASSWORD: "secret",
        });
        assert.notEqual(traversalOutcome.exitCode, 0);
        assert.match(traversalOutcome.stderr, /Archive contains an unsafe path entry, refusing to extract\./);
        assert.equal(await doesPathExist(path.join(traversalOutput, "safe.txt")), false);
        assert.equal(await doesPathExist(path.join(tempRoot, "nested", "escaped.txt")), false);
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
function stepScriptPath(): string {
    const repository: MavenPackageRepository = newMavenRepository();
    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: repository,
            version: "5.0-build-57",
        },
    ]);
    const command: Command = createStep({ package: "application" }).command(release);
    const result: string = command.args[0] ?? "";

    return result;
}

// =====================================================================================================================
async function runStepScript(environment: Record<string, string>): Promise<ScriptRunOutcome> {
    const scriptPath: string = stepScriptPath();
    const result: ScriptRunOutcome = await new Promise<ScriptRunOutcome>((resolve) => {
        childProcess.execFile(
            "bash",
            [scriptPath],
            {
                env: {
                    ...process.env,
                    ...environment,
                },
            },
            (error, stdout, stderr) => {
                let exitCode: number = 0;

                if (error !== null) {
                    exitCode = typeof error.code === "number" ? error.code : 1;
                }

                resolve({
                    exitCode,
                    stdout,
                    stderr,
                });
            },
        );
    });

    return result;
}

// =====================================================================================================================
async function doesPathExist(targetPath: string): Promise<boolean> {
    let result: boolean = true;

    try {
        await fs.lstat(targetPath);
    }
    catch {
        result = false;
    }

    return result;
}

// =====================================================================================================================
// builds a minimal valid stored ZIP archive with explicit Unix file/symlink mode bits in central directory headers
function buildStoredZip(entries: ZipArchiveEntry[]): Buffer {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let offset: number = 0;

    for (const entry of entries) {
        const nameBytes: Buffer = Buffer.from(entry.name, "utf8");
        const contentBytes: Buffer = Buffer.from(entry.content, "utf8");
        const crc: number = zlib.crc32(contentBytes) >>> 0;
        const unixMode: number = entry.isSymlink ? 0o120777 : 0o100644;
        const externalAttributes: number = (unixMode << 16) >>> 0;

        const localHeader: Buffer = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0, 6);
        localHeader.writeUInt16LE(0, 8);
        localHeader.writeUInt16LE(0, 10);
        localHeader.writeUInt16LE(0x0021, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(contentBytes.length, 18);
        localHeader.writeUInt32LE(contentBytes.length, 22);
        localHeader.writeUInt16LE(nameBytes.length, 26);
        localHeader.writeUInt16LE(0, 28);
        localParts.push(localHeader, nameBytes, contentBytes);

        const centralHeader: Buffer = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE((3 << 8) | 20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0, 8);
        centralHeader.writeUInt16LE(0, 10);
        centralHeader.writeUInt16LE(0, 12);
        centralHeader.writeUInt16LE(0x0021, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(contentBytes.length, 20);
        centralHeader.writeUInt32LE(contentBytes.length, 24);
        centralHeader.writeUInt16LE(nameBytes.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(externalAttributes, 38);
        centralHeader.writeUInt32LE(offset, 42);
        centralParts.push(centralHeader, nameBytes);

        offset += 30 + nameBytes.length + contentBytes.length;
    }

    const centralDirectory: Buffer = Buffer.concat(centralParts);
    const endRecord: Buffer = Buffer.alloc(22);
    endRecord.writeUInt32LE(0x06054b50, 0);
    endRecord.writeUInt16LE(0, 4);
    endRecord.writeUInt16LE(0, 6);
    endRecord.writeUInt16LE(entries.length, 8);
    endRecord.writeUInt16LE(entries.length, 10);
    endRecord.writeUInt32LE(centralDirectory.length, 12);
    endRecord.writeUInt32LE(offset, 16);
    endRecord.writeUInt16LE(0, 20);

    const result: Buffer = Buffer.concat([...localParts, centralDirectory, endRecord]);

    return result;
}
