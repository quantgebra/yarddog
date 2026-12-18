import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GitClient } from "@quantgebra/yarddog-runtime/configuration/GitClient.ts";
import type { GitAuthentication } from "@quantgebra/yarddog-runtime/configuration/GitClient.ts";
import type { GitCredentialKind } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { HostEndpoint } from "@quantgebra/yarddog-runtime/ssh/SshHosts.ts";
import type { SshDirectory } from "@quantgebra/yarddog-runtime/ssh/SshDirectory.ts";
import type { SshKeyStore } from "@quantgebra/yarddog-runtime/ssh/SshKeyStore.ts";

// =====================================================================================================================
// what is needed to fetch a git config repository: where it is, which branch, tag or commit, and how to prove who the
// server is. A record of a config repository is one, and so is what an administrator has entered so far.
export type GitSettings = {
    id: string;
    location: string;
    ref: string;
    credential: GitCredentialKind;
    sshKey: string;
};

// =====================================================================================================================
// what fetching a repository came to: the commit, and the folder that holds its files
export type GitCheckout = {
    commit: string;
    checkoutPath: string;
};

// =====================================================================================================================
// the git config repositories of the server and what is kept for them in the git directory: for each, a bare repository
// of what was fetched (mirrors/<id>), a folder of the files of each commit that was in use (checkouts/<id>/<commit>,
// which are never changed once written, so a configuration that is being read is never changed under it), and its
// access token, a file that only the server can read (tokens/<id>). A key for an ssh url is one of the keys that the
// server made, and the machine it is on must be trusted in the known hosts of the server like any other.
export class GitSupport {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // creates a fresh secret for signing or authenticating webhook deliveries to one git config repository
    private static generateWebhookSecret(): string {
        return `whsec_${crypto.randomBytes(32).toString("base64url")}`;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder that all of it is in
    private readonly directory: string;
    // runs git
    private readonly client: GitClient;
    // the ssh directory, whose keys and known hosts an ssh address is fetched with, null when the server has none
    private readonly sshDirectory: SshDirectory | null;
    // the keys that there are, null when the server has no ssh directory
    private readonly keys: SshKeyStore | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(directory: string, sshDirectory: SshDirectory | null, keys: SshKeyStore | null) {
        this.directory = directory;
        this.client = new GitClient(directory);
        this.sshDirectory = sshDirectory;
        this.keys = keys;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // keeps the access token of a repository in a file that only the server can read
    public async storeToken(id: string, token: string): Promise<void> {
        await fs.mkdir(path.dirname(this.tokenFile(id)), {
            recursive: true,
            mode: 0o700,
        });
        await fs.writeFile(this.tokenFile(id), token, { mode: 0o600 });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the repository has an access token
    public async hasToken(id: string): Promise<boolean> {
        return fs.access(this.tokenFile(id)).then(() => true, () => false);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // forgets the access token of the repository
    public async removeToken(id: string): Promise<void> {
        await fs.rm(this.tokenFile(id), { force: true });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // returns the existing webhook secret of the git repository, or creates and stores one when none exists yet
    public async ensureWebhookSecret(id: string): Promise<string> {
        let result: string | null = await this.readWebhookSecret(id);

        if (result === null) {
            result = await this.rotateWebhookSecret(id);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // replaces the webhook secret of the git repository with a newly generated one
    public async rotateWebhookSecret(id: string): Promise<string> {
        const result: string = GitSupport.generateWebhookSecret();
        const secretPath: string = this.webhookSecretFile(id);

        await fs.mkdir(path.dirname(secretPath), {
            recursive: true,
            mode: 0o700,
        });
        await fs.writeFile(secretPath, result, { mode: 0o600 });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the stored webhook secret of the git repository, or null when none has been created
    public async readWebhookSecret(id: string): Promise<string | null> {
        const raw: string = await fs.readFile(this.webhookSecretFile(id), "utf8").catch(() => "");
        const trimmed: string = raw.trim();
        let result: string | null = null;

        if (trimmed !== "") {
            result = trimmed;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes the stored webhook secret of the git repository
    public async removeWebhookSecret(id: string): Promise<void> {
        await fs.rm(this.webhookSecretFile(id), { force: true });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the machine that an ssh address leads to, for trusting it; null for an address of another kind
    public hostEndpointOf(url: string): HostEndpoint | null {
        let result: HostEndpoint | null = null;
        const ssh: ReturnType<typeof GitClient.sshEndpointOf> = GitClient.sshEndpointOf(url);

        if (ssh !== null) {
            result = {
                hostName: ssh.host,
                port: ssh.port,
                userName: ssh.userName,
                hostSpec: ssh.port === 22 ? ssh.host : `[${ssh.host}]:${ssh.port}`,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fetches the branch, tag or commit that the repository is set to use, and writes the files of its commit to a
    // folder of their own, unless that was done before. A folder is written next to its place and moved into it, so one
    // that is there is complete.
    public async fetchAndExport(settings: GitSettings): Promise<GitCheckout> {
        const authentication: GitAuthentication = await this.authenticationFor(settings);
        const mirror: string = this.mirrorOf(settings.id);
        const fetchedCommit: { commit: string } = await this.client.fetch(
            mirror,
            settings.location,
            settings.ref,
            authentication,
        );
        const checkoutPath: string = this.checkoutOf(settings.id, fetchedCommit.commit);
        const doesExist: boolean = await fs.access(checkoutPath).then(() => true, () => false);

        if (!doesExist) {
            const writingPath: string = `${checkoutPath}.writing-${crypto.randomUUID()}`;

            try {
                await this.client.exportTo(mirror, fetchedCommit.commit, writingPath);
                await fs.rename(writingPath, checkoutPath);
            }
            finally {
                await fs.rm(writingPath, {
                    recursive: true,
                    force: true,
                });
            }
        }

        return {
            commit: fetchedCommit.commit,
            checkoutPath,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes the folders of commits of the repository except the ones to keep
    public async prune(id: string, keep: string[]): Promise<void> {
        const root: string = path.join(this.directory, "checkouts", id);
        const names: string[] = await fs.readdir(root).catch(() => []);

        for (const name of names) {
            if (!keep.includes(name)) {
                await fs.rm(path.join(root, name), {
                    recursive: true,
                    force: true,
                });
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes everything that is kept for the repository
    public async forget(id: string): Promise<void> {
        for (const folder of [this.mirrorOf(id), path.join(this.directory, "checkouts", id)]) {
            await fs.rm(folder, {
                recursive: true,
                force: true,
            });
        }

        await this.removeToken(id);
        await this.removeWebhookSecret(id);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the file that holds the access token of the repository
    private tokenFile(id: string): string {
        return path.join(this.directory, "tokens", id);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the file that holds the webhook secret of the repository
    private webhookSecretFile(id: string): string {
        return path.join(this.directory, "webhook-secrets", id);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how git proves who the server is to the repository: with the key of the repository, or its token, or not at all.
    // A key that is not there, or a token that was not given, is an error that says so.
    private async authenticationFor(settings: GitSettings): Promise<GitAuthentication> {
        let result: GitAuthentication = { kind: "none" };

        if (settings.credential === "ssh") {
            if (this.sshDirectory === null || this.keys === null || !(await this.keys.has(settings.sshKey))) {
                throw new Error(
                    `The key "${settings.sshKey}" does not exist. An administrator makes it on the SSH page.`,
                );
            }

            result = {
                kind: "ssh",
                keyFile: this.sshDirectory.keyFile(settings.sshKey),
                knownHostsFile: this.sshDirectory.knownHostsFile(),
            };
        }
        else if (settings.credential === "token") {
            const token: string = await fs.readFile(this.tokenFile(settings.id), "utf8").catch(() => "");

            if (token === "") {
                throw new Error("The access token of the repository is not there. Enter it again.");
            }

            result = {
                kind: "token",
                token,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where what was fetched for the repository is kept
    private mirrorOf(id: string): string {
        return path.join(this.directory, "mirrors", id);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder of the files of a commit of the repository
    private checkoutOf(id: string, commit: string): string {
        return path.join(this.directory, "checkouts", id, commit);
    }
}
