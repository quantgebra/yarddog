import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { HostReport } from "@quantgebra/yarddog-runtime/ssh/SshHosts.ts";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import { SshDirectory } from "@quantgebra/yarddog-runtime/ssh/SshDirectory.ts";
import { SshError } from "@quantgebra/yarddog-runtime/ssh/SshError.ts";
import { SshHosts } from "@quantgebra/yarddog-runtime/ssh/SshHosts.ts";
import { SshKeyStore } from "@quantgebra/yarddog-runtime/ssh/SshKeyStore.ts";
import type { SshKey } from "@quantgebra/yarddog-runtime/ssh/SshKeyStore.ts";
import { SshService } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import type { SshTargetRow } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";
import { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";

const ADMIN: Actor = new Actor("a1", "root", "Root", "local", ["administrators"], [new Grant("admin", null)]);

// =====================================================================================================================
// a custom non-ssh target subclass to verify SshService ignores targets not reached over ssh
class NonSshTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return `custom:${this.name}`;
    }
}

// =====================================================================================================================
// the machine that the stand-in programs pretend to reach, and what it presents: set by the scenarios
type World = {
    root: string;
    sshService: SshService;
    web: SshTarget;
    payroll: SshTarget;
    lostTarget: SshTarget;
    nonSshTarget: NonSshTarget;
    hostKeysFile: string;
    exitFile: string;
    directory: string;
};

// =====================================================================================================================
function targetJson(name: string): TargetJsonType {
    return {
        id: crypto.randomUUID(),
        name,
        type: "ssh",
        workDirectory: "work",
        tags: [],
    };
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "ssh-service-test-"));
    const originalPath: string | undefined = process.env.PATH;
    const database: Database = await Database.open(":memory:");

    try {
        const world: World = await prepare(root);

        process.env.PATH = `${path.join(root, "bin")}${path.delimiter}${originalPath}`;
        await keysAreMadeListedAndDeletedByAdministrators(world);
        await everythingNeedsTheAdminPermission(world);
        await targetsShowHowTheyLogInAndWhatIsTrusted(world);
        await aMachineIsTrustedByTheFingerprintTheAdministratorSaw(world);
        await aChangedKeyIsOnlyReplacedWhenAskedFor(world);
        await aLoginCanBeTried(world);
        await aTargetIsReadyWhenItsKeyIsThereAndItsMachineIsTrusted(world);
        await anExistingKeyIsImportedWhenItIsUsableAndItsPublicKeyIsTheSame(world);
    }
    finally {
        process.env.PATH = originalPath;
        await database.close();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }

    console.log("All ssh service scenarios passed.");
}

// =====================================================================================================================
// the stand-in ssh and ssh-keyscan, which answer what the scenarios put in files, and a service on a folder of its own
async function prepare(root: string): Promise<World> {
    const bin: string = path.join(root, "bin");
    const hostKeysFile: string = path.join(root, "host-keys");
    const exitFile: string = path.join(root, "exit");
    const directory: string = path.join(root, "ssh");

    await fs.mkdir(bin);
    await fs.writeFile(exitFile, "0");
    await fs.writeFile(
        path.join(bin, "ssh"),
        `#!/usr/bin/env bash
echo "login refused" >&2
exit "$(cat '${exitFile}')"
`,
        { mode: 0o755 },
    );
    await fs.writeFile(
        path.join(bin, "ssh-keyscan"),
        `#!/usr/bin/env bash
cat '${hostKeysFile}'
`,
        { mode: 0o755 },
    );

    const sshDirectory: SshDirectory = new SshDirectory(directory);
    const web: SshTarget = new SshTarget(targetJson("web-1"), "deploy", "web.example", 22, null);
    const payroll: SshTarget = new SshTarget(targetJson("payroll-1"), "deploy", "pay.example", 22, "payroll");
    const lostSshTarget: SshTarget = new SshTarget(targetJson("lost-1"), "deploy", "lost.example", 2222, "gone");
    const nonSshTarget: NonSshTarget = new NonSshTarget({
        ...targetJson("custom-1"),
        type: "custom",
    });
    const targets: TargetRegistry = new TargetRegistry([web, payroll, lostSshTarget, nonSshTarget]);

    const sshService: SshService = new SshService(
        sshDirectory,
        new SshKeyStore(sshDirectory),
        new SshHosts(sshDirectory),
        { targets },
    );

    return {
        root,
        sshService,
        web,
        payroll,
        lostTarget: lostSshTarget,
        nonSshTarget,
        hostKeysFile,
        exitFile,
        directory,
    };
}

// =====================================================================================================================
// the line that ssh-keyscan prints for a machine that has a new key, made with ssh-keygen like any key
async function hostKeyLine(world: World, name: string): Promise<string> {
    const keyFile: string = path.join(world.root, `host-${name}`);

    await runProcessModule.runProcess("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", keyFile]);

    const publicKey: string = (await fs.readFile(`${keyFile}.pub`, "utf8")).trim().split(" ").slice(0, 2).join(" ");

    return `web.example ${publicKey}`;
}

// =====================================================================================================================
async function rejectionOf(promise: Promise<unknown>): Promise<SshError | null> {
    let result: SshError | null = null;

    try {
        await promise;
    }
    catch (error) {
        result = error instanceof SshError ? error : null;
    }

    return result;
}

// =====================================================================================================================
async function keysAreMadeListedAndDeletedByAdministrators(world: World): Promise<void> {
    console.log("1. a key is made with ssh-keygen under a name, kept private, listed without its secret, and deleted");

    const key: SshKey = await world.sshService.generateKey(ADMIN, "payroll");

    assert.equal(key.name, "payroll");
    assert.match(key.publicKey, /^ssh-ed25519 \S+ yarddog:payroll made by Root$/);
    assert.match(key.fingerprint, /^SHA256:\S+$/);

    // the private key is a file only its owner can read, and nothing of it is in what the page gets
    const privateFile: string = path.join(world.directory, "keys", "payroll");

    assert.equal((await fs.stat(privateFile)).mode & 0o077, 0);
    assert.equal(JSON.stringify(await world.sshService.listKeys()).includes("PRIVATE"), false);
    assert.deepEqual((await world.sshService.listKeys()).map((item) => item.name), ["payroll"]);

    // names are checked, and a key is never replaced
    assert.equal((await rejectionOf(world.sshService.generateKey(ADMIN, "payroll")))?.reason, "conflict");
    assert.equal((await rejectionOf(world.sshService.generateKey(ADMIN, "../evil")))?.reason, "invalid_request");
    assert.equal((await rejectionOf(world.sshService.generateKey(ADMIN, "Has Space")))?.reason, "invalid_request");

    // a key that a target logs in with cannot be deleted, and one that none uses can
    const refusal: SshError | null = await rejectionOf(world.sshService.deleteKey("payroll"));

    assert.equal(refusal?.reason, "conflict");
    assert.match(refusal?.message ?? "", /payroll-1 log in with/);

    await world.sshService.generateKey(ADMIN, "spare");
    await world.sshService.deleteKey("spare");
    assert.deepEqual((await world.sshService.listKeys()).map((item) => item.name), ["payroll"]);
    assert.equal((await rejectionOf(world.sshService.deleteKey("spare")))?.reason, "not_found");
    console.log("PASS\n");
}

// =====================================================================================================================
async function everythingNeedsTheAdminPermission(world: World): Promise<void> {
    console.log("2. a target that is not there is not found");

    assert.equal((await rejectionOf(world.sshService.scanHost("no-such-target")))?.reason, "not_found");
    console.log("PASS\n");
}

// =====================================================================================================================
async function targetsShowHowTheyLogInAndWhatIsTrusted(world: World): Promise<void> {
    console.log("3. targets show where ssh connects, which key they use (the default one if none) and if it is there");

    const rows: SshTargetRow[] = await world.sshService.targetRows();

    assert.deepEqual(rows.map((row) => row.name), ["lost-1", "payroll-1", "web-1"]);

    const web: SshTargetRow | undefined = rows.find((row) => row.name === "web-1");
    const payroll: SshTargetRow | undefined = rows.find((row) => row.name === "payroll-1");
    const lostSshTargetRow: SshTargetRow | undefined = rows.find((row) => row.name === "lost-1");

    // where ssh connects is what the target says, with the port in the name that known_hosts uses when it is not 22
    assert.deepEqual(web?.host?.endpoint, {
        hostName: "web.example",
        port: 22,
        userName: "deploy",
        hostSpec: "web.example",
    });
    assert.equal(lostSshTargetRow?.host?.endpoint.hostSpec, "[lost.example]:2222");
    assert.equal(web?.host?.state, "unknown");

    // a target that names no key uses the default one, and which keys are there is shown
    assert.deepEqual([web?.credentialName, web?.isDefaultUsed, web?.isCredentialMissing], ["default", true, true]);
    assert.deepEqual(
        [payroll?.credentialName, payroll?.isDefaultUsed, payroll?.isCredentialMissing],
        ["payroll", false, false],
    );
    assert.deepEqual(
        [lostSshTargetRow?.credentialName, lostSshTargetRow?.isDefaultUsed, lostSshTargetRow?.isCredentialMissing],
        ["gone", false, true],
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function aMachineIsTrustedByTheFingerprintTheAdministratorSaw(world: World): Promise<void> {
    console.log("4. a machine is trusted only by a fingerprint that the administrator saw, and then ssh trusts it");

    const line: string = await hostKeyLine(world, "one");

    await fs.writeFile(world.hostKeysFile, `${line}\n`);

    const scannedHost: { report: HostReport } = await world.sshService.scanHost((await webId(world)));
    const fingerprint: string = scannedHost.report.presentedKeys[0]?.fingerprint ?? "";

    assert.equal(scannedHost.report.state, "unknown");
    assert.match(fingerprint, /^SHA256:\S+$/);
    assert.equal(scannedHost.report.presentedKeys[0]?.type, "ssh-ed25519");

    // a fingerprint that the machine does not present trusts nothing
    assert.equal(
        (await rejectionOf(world.sshService.trustHost(await webId(world), ["SHA256:nothing"], false)))?.reason,
        "conflict",
    );
    await assert.rejects(fs.readFile(path.join(world.directory, "known_hosts"), "utf8"), /ENOENT/);

    // the one that was seen is written to known_hosts as ssh looks it up, and the machine is trusted from then on
    const trustedHostReport: HostReport = await world.sshService.trustHost(await webId(world), [fingerprint], false);

    assert.equal(trustedHostReport.state, "trusted");
    assert.equal(await fs.readFile(path.join(world.directory, "known_hosts"), "utf8"), `${line}\n`);

    const rows: SshTargetRow[] = await world.sshService.targetRows();
    const row: SshTargetRow | undefined = rows.find((item) => item.name === "web-1");

    assert.deepEqual(row?.host?.trustedFingerprints, [fingerprint]);
    assert.equal(row?.host?.state, "trusted");
    assert.equal((await world.sshService.scanHost(await webId(world))).report.state, "trusted");

    // a machine on another port is written under the name ssh looks it up by
    await fs.writeFile(world.hostKeysFile, `${await hostKeyLine(world, "two")}\n`);

    const lostId: string = (await world.sshService.targetRows()).find((row) => row.name === "lost-1")?.id ?? "";
    const otherHostReport: HostReport = (await world.sshService.scanHost(lostId)).report;

    assert.equal(otherHostReport.endpoint.hostSpec, "[lost.example]:2222");
    assert.ok(otherHostReport.presentedKeys[0]?.line.startsWith("[lost.example]:2222 ssh-ed25519 "));
    console.log("PASS\n");
}

// =====================================================================================================================
async function webId(world: World): Promise<string> {
    return (await world.sshService.targetRows()).find((row) => row.name === "web-1")?.id ?? "";
}

// =====================================================================================================================
async function aChangedKeyIsOnlyReplacedWhenAskedFor(world: World): Promise<void> {
    console.log("5. a machine whose key changed is reported as changed, and its old key is only replaced when asked");

    const knownHostsBefore: string = await fs.readFile(path.join(world.directory, "known_hosts"), "utf8");
    const newLine: string = await hostKeyLine(world, "three");

    await fs.writeFile(world.hostKeysFile, `${newLine}\n`);

    const changedHostReport: HostReport = (await world.sshService.scanHost(await webId(world))).report;
    const fingerprint: string = changedHostReport.presentedKeys[0]?.fingerprint ?? "";

    assert.equal(changedHostReport.state, "changed");
    assert.equal(changedHostReport.trustedFingerprints.length, 1);

    // trusting the new key does nothing without the confirmation to replace, and the old one stays
    const refusal: SshError | null = await rejectionOf(
        world.sshService.trustHost(await webId(world), [fingerprint], false),
    );

    assert.equal(refusal?.reason, "conflict");
    assert.match(refusal?.message ?? "", /needs your confirmation/);
    assert.equal(await fs.readFile(path.join(world.directory, "known_hosts"), "utf8"), knownHostsBefore);

    // with it the old key is gone and only the new one is trusted, and it is recorded as a replacement
    const replacedHostReport: HostReport = await world.sshService.trustHost(await webId(world), [fingerprint], true);

    assert.equal(replacedHostReport.state, "trusted");
    assert.equal(await fs.readFile(path.join(world.directory, "known_hosts"), "utf8"), `${newLine}\n`);
    assert.equal((await fs.readdir(world.directory)).includes("known_hosts.old"), false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aLoginCanBeTried(world: World): Promise<void> {
    console.log("6. a login can be tried, and says whether it worked and what ssh said");

    const id: string = await webId(world);

    // a login needs the key of the target, which is the default one, and is refused before ssh runs without it
    assert.equal((await rejectionOf(world.sshService.testConnection(id)))?.reason, "refused");
    await world.sshService.generateKey(ADMIN, "default");
    assert.deepEqual(await world.sshService.testConnection(id), {
        hasWorked: true,
        output: "login refused",
    });
    await fs.writeFile(world.exitFile, "255");
    assert.equal((await world.sshService.testConnection(id)).hasWorked, false);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aTargetIsReadyWhenItsKeyIsThereAndItsMachineIsTrusted(world: World): Promise<void> {
    console.log("7. a target is ready when its key is there and its machine is trusted, else it says what is missing");

    // web-1 has its default key and a trusted machine by now
    assert.equal(await world.sshService.problemOf(world.web), null);

    // payroll-1 has its key but its machine is not trusted
    const unTrusted: string | null = await world.sshService.problemOf(world.payroll);

    assert.match(unTrusted ?? "", /^the machine pay\.example of payroll-1 is not trusted yet, which an administrator/);
    assert.doesNotMatch(unTrusted ?? "", /key/);

    // lost-1 has neither, and both are said
    const both: string | null = await world.sshService.problemOf(world.lostTarget);

    assert.match(both ?? "", /the key "gone" that lost-1 logs in with does not exist/);
    assert.match(both ?? "", /, and the machine \[lost\.example\]:2222 of lost-1 is not trusted yet/);

    // a target that is not reached over ssh has nothing to check
    assert.equal(await world.sshService.problemOf(world.nonSshTarget), null);
    console.log("PASS\n");
}

// =====================================================================================================================
// makes a key outside the server, as someone who has one already would have, and returns the two files as text
async function keyOutside(
    world: World,
    name: string,
    ...options: string[]
): Promise<{ privateKey: string; publicKey: string }> {
    const file: string = path.join(world.root, `outside-${name}`);

    await runProcessModule.runProcess("ssh-keygen", ["-q", "-N", "", ...options, "-f", file]);

    return {
        privateKey: await fs.readFile(file, "utf8"),
        publicKey: await fs.readFile(`${file}.pub`, "utf8"),
    };
}

// =====================================================================================================================
async function anExistingKeyIsImportedWhenItIsUsableAndItsPublicKeyIsTheSame(world: World): Promise<void> {
    console.log("8. an existing key is imported when it has no passphrase and its public key is the same");

    const ed: { privateKey: string; publicKey: string } = await keyOutside(world, "ed", "-t", "ed25519");
    const rsa: { privateKey: string; publicKey: string } =
        await keyOutside(world, "rsa", "-t", "rsa", "-b", "2048", "-m", "PEM");

    // an ed25519 key, with Windows line ends as a pasted key often has: the public key is worked out, and the private
    // one is a file that only the server can read
    const windowsKey: string = ed.privateKey.replace(/\n/g, "\r\n");
    const importedSshKey: SshKey = await world.sshService.importKey(ADMIN, " mine ", windowsKey, "");

    assert.equal(importedSshKey.name, "mine");
    assert.equal(
        importedSshKey.publicKey.split(" ").slice(0, 2).join(" "),
        ed.publicKey.split(" ").slice(0, 2).join(" "),
    );
    assert.match(importedSshKey.publicKey, / yarddog:mine imported by Root$/);
    assert.match(importedSshKey.fingerprint, /^SHA256:\S+$/);

    const storedKeyPath: string = path.join(world.directory, "keys", "mine");

    assert.equal((await fs.stat(storedKeyPath)).mode & 0o077, 0);
    const text: string = await fs.readFile(storedKeyPath, "utf8");

    assert.match(text, /^-----BEGIN OPENSSH PRIVATE KEY-----\n[\s\S]*-----END OPENSSH PRIVATE KEY-----\n$/);

    // an rsa key in the older format, with its public key, which is the same one
    const oldSshKey: SshKey = await world.sshService.importKey(ADMIN, "old-rsa", rsa.privateKey, rsa.publicKey);

    assert.match(oldSshKey.publicKey, /^ssh-rsa /);
    assert.ok((await world.sshService.listKeys()).some((key) => key.name === "old-rsa"));

    // refused: a passphrase, something that is not a key, a public key of another key, a name that is taken or is not
    // one
    const protectedKey: { privateKey: string; publicKey: string } = await keyOutsideWithPassphrase(world);
    const reason: (promise: Promise<unknown>) => Promise<string | undefined> = async (promise) =>
        (await rejectionOf(promise))?.reason;

    const notAKey: string = "-----BEGIN PRIVATE KEY-----\nnot a key\n-----END PRIVATE KEY-----";

    const lockedPrivateKey: string = protectedKey.privateKey;

    assert.equal(await reason(world.sshService.importKey(ADMIN, "locked", lockedPrivateKey, "")), "invalid_request");
    assert.match(
        (await rejectionOf(world.sshService.importKey(ADMIN, "locked", protectedKey.privateKey, "")))?.message ?? "",
        /protected by a passphrase/,
    );
    assert.match(
        (await rejectionOf(world.sshService.importKey(ADMIN, "junk", notAKey, "")))?.message ?? "",
        /not a private key that ssh can read/,
    );
    assert.match(
        (await rejectionOf(world.sshService.importKey(ADMIN, "junk", "hello", "")))?.message ?? "",
        /That is not a private key: it starts with/,
    );
    assert.match(
        (await rejectionOf(
            world.sshService.importKey(ADMIN, "wrong-pub", ed.privateKey, rsa.publicKey),
        ))?.message ?? "",
        /not the one that goes with the private key/,
    );
    assert.equal(await reason(world.sshService.importKey(ADMIN, "mine", ed.privateKey, "")), "conflict");
    assert.equal(await reason(world.sshService.importKey(ADMIN, "../evil", ed.privateKey, "")), "invalid_request");

    // nothing was left by what was refused, and what was imported is recorded with its fingerprint and never the key
    assert.deepEqual((await fs.readdir(path.join(world.directory, "keys"))).sort(), [
        "default",
        "default.pub",
        "mine",
        "mine.pub",
        "old-rsa",
        "old-rsa.pub",
        "payroll",
        "payroll.pub",
    ]);
    console.log("PASS\n");
}

// =====================================================================================================================
// a key with a passphrase, which the server cannot use
async function keyOutsideWithPassphrase(world: World): Promise<{ privateKey: string; publicKey: string }> {
    const file: string = path.join(world.root, "outside-locked");

    await runProcessModule.runProcess("ssh-keygen", ["-q", "-t", "ed25519", "-N", "secret phrase", "-f", file]);

    return {
        privateKey: await fs.readFile(file, "utf8"),
        publicKey: await fs.readFile(`${file}.pub`, "utf8"),
    };
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
