import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { SshDirectory } from "@quantgebra/yarddog-runtime/ssh/SshDirectory.ts";
import { SshError } from "@quantgebra/yarddog-runtime/ssh/SshError.ts";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import type { ProcessResult } from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import * as sshOptionsModule from "@quantgebra/yarddog-runtime/ssh/SshOptions.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";

// =====================================================================================================================
// where ssh will connect for a target, once its config and the profile in it are applied: the machine and the port, and
// the name that the machine is found under in known_hosts (the host, with the port when it is not 22)
export type HostEndpoint = {
    hostName: string;
    port: number;
    userName: string | null;
    hostSpec: string;
};

// =====================================================================================================================
// one key that a machine presents: its kind, the fingerprint that people compare it by, and the line for known_hosts
export type HostKey = {
    type: string;
    fingerprint: string;
    line: string;
};

// =====================================================================================================================
// whether a machine is trusted: no key of it is known, a key that it presents is known, or keys are known and it
// presents none of them, which is a changed key (a rebuilt machine, or someone in between)
export type HostState = "unknown" | "trusted" | "changed";

// =====================================================================================================================
// what is known of a machine: where it is, which fingerprints are trusted for it, and, after a scan, the keys it
// presents now
export type HostReport = {
    endpoint: HostEndpoint;
    trustedFingerprints: string[];
    presentedKeys: HostKey[];
    state: HostState;
};

// =====================================================================================================================
// the machines that the server logs in to, and which of them it trusts: the keys that machines present, the file
// known_hosts of the ssh directory, and a real login to try. A host is only trusted by an administrator who has seen
// its fingerprint; ssh itself is told never to trust one by itself.
export class SshHosts {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // ensures an endpoint has a safe host name and port before passing it to OpenSSH utilities or known_hosts
    private static checkEndpoint(endpoint: HostEndpoint): void {
        const isPortValid: boolean = Number.isInteger(endpoint.port) && endpoint.port >= 1 && endpoint.port <= 65535;
        const isHostValid: boolean = SshTarget.isValidHost(endpoint.hostName);
        const hasSafeHostSpec: boolean = endpoint.hostSpec !== ""
            && !endpoint.hostSpec.startsWith("-")
            && !/[\s\u0000-\u001f\u007f]/.test(endpoint.hostSpec);

        if (!isHostValid || !isPortValid || !hasSafeHostSpec) {
            throw new SshError("invalid_request", `Invalid SSH host or port: "${endpoint.hostName}:${endpoint.port}".`);
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the ssh directory, whose known_hosts is written
    private readonly sshDirectory: SshDirectory;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(sshDirectory: SshDirectory) {
        this.sshDirectory = sshDirectory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where ssh will connect for the target, which the target says itself
    public endpointOf(target: SshTarget): HostEndpoint {
        return {
            hostName: target.host,
            port: target.port,
            userName: target.userName,
            hostSpec: target.hostSpec(),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what is known of a target's machine without asking it: where it is and which fingerprints are trusted; its state
    // is unknown or, when fingerprints are trusted, trusted (whether it still presents them is for a scan to find out)
    public async known(target: SshTarget): Promise<HostReport> {
        return this.knownAt(this.endpointOf(target));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what is known of a machine at an endpoint without asking it, for a machine that is not a target, such as the one
    // a git repository is on
    public async knownAt(endpoint: HostEndpoint): Promise<HostReport> {
        const trustedHostFingerprints: string[] = await this.trustedFingerprints(endpoint);

        return {
            endpoint,
            trustedFingerprints: trustedHostFingerprints,
            presentedKeys: [],
            state: trustedHostFingerprints.length > 0 ? "trusted" : "unknown",
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the machine of a target for its keys, and says which are trusted: what an administrator looks at before
    // trusting it
    public async scan(target: SshTarget): Promise<HostReport> {
        return this.scanAt(this.endpointOf(target));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the machine at an endpoint for its keys, for a machine that is not a target
    public async scanAt(endpoint: HostEndpoint): Promise<HostReport> {
        const trustedHostFingerprints: string[] = await this.trustedFingerprints(endpoint);
        const presentedKeys: HostKey[] = await this.scanKeys(endpoint);

        return {
            endpoint,
            trustedFingerprints: trustedHostFingerprints,
            presentedKeys: presentedKeys,
            state: this.stateOf(trustedHostFingerprints, presentedKeys),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the machine's keys with the fingerprints that the administrator accepted to known_hosts. The machine is
    // asked again, and only keys that have an accepted fingerprint are written, so a machine that changed its key since
    // the administrator looked is not trusted by mistake. When keys are trusted already and the machine presents none
    // of them, which is a changed key, the old ones are only replaced when the administrator said so.
    public async trust(target: SshTarget, acceptedFingerprints: string[], shouldReplace: boolean): Promise<HostReport> {
        return this.trustAt(this.endpointOf(target), acceptedFingerprints, shouldReplace);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // trusts the machine at an endpoint, as trust does for a target
    public async trustAt(
        endpoint: HostEndpoint,
        acceptedFingerprints: string[],
        shouldReplace: boolean,
    ): Promise<HostReport> {
        const report: HostReport = await this.scanAt(endpoint);
        const chosenKeys: HostKey[] = report.presentedKeys.filter(
            (key) => acceptedFingerprints.includes(key.fingerprint),
        );

        if (chosenKeys.length === 0) {
            throw new SshError(
                "conflict",
                "The machine presents other keys than the ones you saw. Look at its fingerprints again.",
            );
        }

        if (report.state === "changed" && !shouldReplace) {
            throw new SshError(
                "conflict",
                "The machine's key is not the one that is trusted for it. Replacing it needs your confirmation.",
            );
        }

        const file: string = this.sshDirectory.knownHostsFile();

        await fs.mkdir(path.dirname(file), { recursive: true });

        if (report.state === "changed") {
            await runProcessModule.runProcess("ssh-keygen", ["-R", report.endpoint.hostSpec, "-f", file]);
            await fs.rm(`${file}.old`, { force: true });
        }

        const existingText: string = await fs.readFile(file, "utf8").catch(() => "");
        const isBreakNeeded: boolean = existingText !== "" && !existingText.endsWith("\n");
        const separator: string = isBreakNeeded ? "\n" : "";

        await fs.appendFile(file, `${separator}${chosenKeys.map((key) => key.line).join("\n")}\n`);

        return {
            ...report,
            trustedFingerprints: chosenKeys.map((key) => key.fingerprint).sort(),
            state: "trusted",
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tries a real login to the target's machine, without asking anything, and says whether it worked and what ssh said
    public async testConnection(target: SshTarget): Promise<{ hasWorked: boolean; output: string }> {
        const result: ProcessResult = await runProcessModule.runProcess(
            "ssh",
            [...this.optionsFor(target), "-o", "ConnectTimeout=10", target.destination(), "true"],
            { timeoutMs: 30000 },
        );

        return {
            hasWorked: result.exitCode === 0,
            output: result.stderr.trim() || result.stdout.trim(),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fingerprints that are trusted for a machine: those in the known_hosts of the ssh directory, which is the only
    // place that ssh is told to look
    private async trustedFingerprints(endpoint: HostEndpoint): Promise<string[]> {
        SshHosts.checkEndpoint(endpoint);
        const fingerprints: Set<string> = new Set();
        const file: string = this.sshDirectory.knownHostsFile();
        const doesExist: boolean = await fs.access(file).then(() => true, () => false);

        if (doesExist) {
            const result: ProcessResult = await runProcessModule.runProcess(
                "ssh-keygen",
                ["-l", "-E", "sha256", "-F", endpoint.hostSpec, "-f", file],
            );

            // a line is the machine's name, the kind of key and its fingerprint
            const keyLines: string[] = result.stdout.split("\n").filter((item) => !item.startsWith("#"));

            for (const line of keyLines) {
                const words: string[] = line.trim().split(/\s+/);
                const fingerprint: string | undefined = words.find((word) => word.startsWith("SHA256:"));

                if (fingerprint !== undefined) {
                    fingerprints.add(fingerprint);
                }
            }
        }

        return [...fingerprints].sort();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the keys that a machine presents now, found by asking it (ssh-keyscan); none, with the reason, when it does not
    // answer
    private async scanKeys(endpoint: HostEndpoint): Promise<HostKey[]> {
        SshHosts.checkEndpoint(endpoint);
        const processResult: ProcessResult = await runProcessModule.runProcess(
            "ssh-keyscan",
            ["-T", "10", "-p", String(endpoint.port), "-t", "ed25519,ecdsa,rsa", "--", endpoint.hostName],
            { timeoutMs: 30000 },
        );
        const lines: string[] = processResult.stdout
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line !== "" && !line.startsWith("#"));

        if (lines.length === 0) {
            throw new SshError(
                "refused",
                `${endpoint.hostName} port ${endpoint.port} presented no host key: `
                + `${processResult.stderr.trim() || "it did not answer"}`,
            );
        }

        let result: HostKey[] = [];
        const folder: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-scan-"));
        const file: string = path.join(folder, "keys");

        try {
            await fs.writeFile(file, `${lines.join("\n")}\n`);

            const fingerprints: ProcessResult = await runProcessModule.runProcess(
                "ssh-keygen",
                ["-l", "-E", "sha256", "-f", file],
            );
            const printedLines: string[] = fingerprints.stdout.split("\n").filter((line) => line.trim() !== "");

            result = lines.map((line, index) => ({
                type: line.split(/\s+/)[1] ?? "",
                fingerprint: printedLines[index]?.trim().split(/\s+/)[1] ?? "",
                // known_hosts names the machine as ssh looks it up, so the port is part of it when it is not 22
                line: `${endpoint.hostSpec} ${line.split(/\s+/).slice(1).join(" ")}`,
            }));
        }
        finally {
            await fs.rm(folder, {
                recursive: true,
                force: true,
            });
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the keys that a machine presents are trusted, given the fingerprints that are
    private stateOf(trustedFingerprints: string[], presentedKeys: HostKey[]): HostState {
        let result: HostState = "unknown";

        if (trustedFingerprints.length > 0) {
            if (presentedKeys.some((key) => trustedFingerprints.includes(key.fingerprint))) {
                result = "trusted";
            }
            else {
                result = "changed";
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the options that ssh is run with for the target, or the reason it cannot be: a key that is not there
    private optionsFor(target: SshTarget): string[] {
        let result: string[] = [];

        try {
            result = sshOptionsModule.sshOptions(target, this.sshDirectory.directory);
        }
        catch (error) {
            throw new SshError("refused", error instanceof Error ? error.message : String(error));
        }

        return result;
    }
}
