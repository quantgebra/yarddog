import type { Stats } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { SshDirectory } from "@quantgebra/yarddog-runtime/ssh/SshDirectory.ts";
import { SshError } from "@quantgebra/yarddog-runtime/ssh/SshError.ts";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import type { ProcessResult } from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";

// =====================================================================================================================
// the longest private key that is imported, in characters, which is longer than any real one (an RSA key of 8192 bits
// is under 7000)
const MAXIMUM_KEY_LENGTH: number = 20000;

// =====================================================================================================================
// a key of the server, as the page of keys shows it: its name (which targets name it by), its public key, which
// is what goes on the machines, the fingerprint of that, and when it was made. The private key is never shown.
export type SshKey = {
    name: string;
    comment: string;
    publicKey: string;
    fingerprint: string;
    createdAt: Date;
};

// =====================================================================================================================
// the keys that the server logs in to machines with: made here, kept as private key files in the keys folder of the ssh
// directory (each with its public key beside it), found by name. The server makes them with ssh-keygen, so they are
// what ssh itself makes, and it never reads or shows a private key.
export class SshKeyStore {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the ssh directory whose keys these are
    private readonly sshDirectory: SshDirectory;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(sshDirectory: SshDirectory) {
        this.sshDirectory = sshDirectory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether there is a key with the name, without reading it
    public async has(name: string): Promise<boolean> {
        let result: boolean = false;

        if (SshTarget.CREDENTIAL_NAME_REGEXP.test(name)) {
            result = await fs.access(this.sshDirectory.keyFile(name)).then(() => true, () => false);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every key, by name
    public async list(): Promise<SshKey[]> {
        const result: SshKey[] = [];
        let names: string[] = [];

        try {
            names = (await fs.readdir(this.sshDirectory.keysDirectory()))
                .filter((file) => file.endsWith(".pub"))
                .map((file) => file.slice(0, -".pub".length))
                .filter((name) => SshTarget.CREDENTIAL_NAME_REGEXP.test(name))
                .sort();
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
        }

        for (const name of names) {
            const key: SshKey | null = await this.read(name);

            if (key !== null) {
                result.push(key);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes a key under a name that is not used yet (an ed25519 key without a passphrase, since nobody is there to type
    // one), with a comment that says what it is for, and returns it. A key is never replaced: delete it first.
    public async generate(name: string, purpose: string): Promise<SshKey> {
        if (!SshTarget.CREDENTIAL_NAME_REGEXP.test(name)) {
            throw new SshError(
                "invalid_request",
                "A key is named with lower case letters, digits and dashes, starting with one, up to 63 characters.",
            );
        }

        if ((await this.read(name)) !== null) {
            throw new SshError("conflict", `There is already a key named "${name}". Delete it first to make another.`);
        }

        await this.sshDirectory.ensure();

        const comment: string = (`yarddog:${name} ${purpose}`).trim().replace(/[\r\n]+/g, " ");
        const processResult: ProcessResult = await runProcessModule.runProcess(
            "ssh-keygen",
            ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", this.sshDirectory.keyFile(name)],
        );
        const result: SshKey | null = await this.read(name);

        if (processResult.exitCode !== 0 || result === null) {
            throw new SshError(
                "refused",
                `ssh-keygen could not make the key: ${processResult.stderr.trim() || processResult.stdout.trim()}`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // keeps a private key that already exists under a name that is not used yet, with its public key beside it: the
    // public key is worked out from the private one, and when one is given it must be the same. A key is never
    // replaced. The private key is written as a file that only the server can read, and is never shown or recorded
    // anywhere else.
    public async import(
        name: string,
        privateKeyText: string,
        publicKeyText: string,
        purpose: string,
    ): Promise<SshKey> {
        const privateKey: string = `${privateKeyText.replace(/\r\n?/g, "\n").trim()}\n`;

        if (!SshTarget.CREDENTIAL_NAME_REGEXP.test(name)) {
            throw new SshError(
                "invalid_request",
                "A key is named with lower case letters, digits and dashes, starting with one, up to 63 characters.",
            );
        }

        if (privateKey.length > MAXIMUM_KEY_LENGTH || !/^-----BEGIN [A-Z ]*PRIVATE KEY-----\n/.test(privateKey)) {
            throw new SshError(
                "invalid_request",
                "That is not a private key: it starts with -----BEGIN ... PRIVATE KEY-----.",
            );
        }

        if ((await this.read(name)) !== null) {
            throw new SshError(
                "conflict",
                `There is already a key named "${name}". Delete it first to import another.`,
            );
        }

        const derivedParts: string[] = (await this.publicKeyOf(privateKey)).split(/\s+/);
        const givenParts: string[] = publicKeyText.trim().split("\n")[0]?.trim().split(/\s+/) ?? [];

        if (publicKeyText.trim() !== "" && (givenParts[0] !== derivedParts[0] || givenParts[1] !== derivedParts[1])) {
            throw new SshError("invalid_request", "The public key is not the one that goes with the private key.");
        }

        await this.sshDirectory.ensure();

        const comment: string = `yarddog:${name} ${purpose}`.trim().replace(/[\r\n]+/g, " ");
        const file: string = this.sshDirectory.keyFile(name);

        await fs.writeFile(file, privateKey, {
            mode: 0o600,
            flag: "wx",
        });
        await fs.writeFile(`${file}.pub`, `${derivedParts[0]} ${derivedParts[1]} ${comment}\n`);

        const result: SshKey | null = await this.read(name);

        if (result === null) {
            throw new SshError("refused", "The key was written but cannot be read back.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes a key and its public key; nothing can be logged in with it afterwards
    public async delete(name: string): Promise<void> {
        if (!SshTarget.CREDENTIAL_NAME_REGEXP.test(name) || (await this.read(name)) === null) {
            throw new SshError("not_found", `There is no key named "${name}".`);
        }

        const file: string = this.sshDirectory.keyFile(name);

        await fs.rm(file, { force: true });
        await fs.rm(`${file}.pub`, { force: true });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a key by its name, null when there is none
    private async read(name: string): Promise<SshKey | null> {
        let result: SshKey | null = null;
        const publicFile: string = `${this.sshDirectory.keyFile(name)}.pub`;

        try {
            const text: string = (await fs.readFile(publicFile, "utf8")).trim();
            const stat: Stats = await fs.stat(publicFile);

            result = {
                name,
                comment: text.split(/\s+/).slice(2).join(" "),
                publicKey: text,
                fingerprint: await this.fingerprintOf(publicFile),
                createdAt: stat.mtime,
            };
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fingerprint of the public key in a file, the way ssh shows it (SHA256:...)
    private async fingerprintOf(publicKeyFile: string): Promise<string> {
        const processResult: ProcessResult = await runProcessModule.runProcess(
            "ssh-keygen",
            ["-l", "-E", "sha256", "-f", publicKeyFile],
        );
        const result: string = processResult.stdout.trim().split(/\s+/)[1] ?? "";

        if (processResult.exitCode !== 0 || result === "") {
            throw new SshError("refused", `ssh-keygen could not read ${publicKeyFile}: ${processResult.stderr.trim()}`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the public key that goes with a private key given as text, found by asking ssh-keygen, which reads every kind of
    // private key that ssh does. A key that has a passphrase cannot be used, since nobody is there to type it, and
    // something that is not a private key says so. The text is written to a folder of its own that only the server can
    // enter, for the time that it takes, and is not kept.
    private async publicKeyOf(privateKey: string): Promise<string> {
        let result: string = "";
        const scratch: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-key-"));

        try {
            const file: string = path.join(scratch, "key");

            await fs.writeFile(file, privateKey, { mode: 0o600 });

            const processResult: ProcessResult = await runProcessModule.runProcess(
                "ssh-keygen",
                ["-y", "-P", "", "-f", file],
            );

            result = processResult.stdout.trim().split("\n")[0] ?? "";

            if (processResult.exitCode !== 0 || result === "") {
                if (/passphrase/i.test(processResult.stderr)) {
                    throw new SshError(
                        "invalid_request",
                        "That key is protected by a passphrase, and the server cannot type one. Remove the passphrase "
                        + "(ssh-keygen -p -N \"\" -f <key file>) and import it again.",
                    );
                }

                throw new SshError("invalid_request", "That is not a private key that ssh can read.");
            }
        }
        finally {
            await fs.rm(scratch, {
                recursive: true,
                force: true,
            });
        }

        return result;
    }

}
