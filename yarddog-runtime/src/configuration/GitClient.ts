import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import type { ProcessResult } from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";

// =====================================================================================================================
// how the server proves who it is to a git repository: not at all, with a key of the server (an ssh url), or with an
// access token (an https url)
export type GitAuthentication =
    | { kind: "none" }
    | { kind: "ssh"; keyFile: string; knownHostsFile: string }
    | { kind: "token"; token: string };

// =====================================================================================================================
// the kind of address a git repository has, which says how it is reached: over https, over ssh, or on this machine
export type GitUrlKind = "https" | "ssh" | "local";

// =====================================================================================================================
// where an ssh url leads: the user, the machine and the port
export type GitSshEndpoint = {
    userName: string;
    host: string;
    port: number;
};

// =====================================================================================================================
// what fetching a repository found: the commit that the branch, tag or commit that was asked for is at
export type GitFetched = {
    commit: string;
};

// =====================================================================================================================
// the password program that git asks for a token, which prints the user name and the token that the server hands it in
// its environment, so that the token is never on a command line, in a url or in a file that git reads
const ASKPASS_SCRIPT: string = `#!/bin/sh
case "$1" in
    Username*) printf '%s\\n' "\${YARDDOG_GIT_USER:-x-access-token}" ;;
    *) printf '%s\\n' "$YARDDOG_GIT_TOKEN" ;;
esac
`;

// =====================================================================================================================
// the programs of git that the server reads config repositories with: it fetches only the one branch, tag or commit
// that a repository is set to use, at depth one, into a bare repository of its own, and writes the files of a commit
// into a folder. It ignores every git setting of the machine, never asks anything, and speaks only the protocols that a
// config repository needs.
export class GitClient {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // how an address is reached: https and http, ssh (ssh:// and the user@host:path form), or a path or file:// url on
    // this machine
    public static kindOf(url: string): GitUrlKind {
        let result: GitUrlKind = "local";

        if (/^https?:\/\//i.test(url)) {
            result = "https";
        }
        else if (/^ssh:\/\//i.test(url) || /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:/.test(url)) {
            result = "ssh";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the user, machine and port of an ssh address, null for another kind
    public static sshEndpointOf(url: string): GitSshEndpoint | null {
        let result: GitSshEndpoint | null = null;
        const uri: RegExpExecArray | null = /^ssh:\/\/(?:([^@/]+)@)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?\//i.exec(url);
        const scp: RegExpExecArray | null = /^([A-Za-z0-9._-]+)@([A-Za-z0-9._-]+):/.exec(url);

        if (uri !== null) {
            result = {
                userName: uri[1] ?? "git",
                host: (uri[2] ?? "").replace(/^\[|\]$/g, ""),
                port: Number(uri[3] ?? "22"),
            };
        }
        else if (scp !== null) {
            result = {
                userName: scp[1] ?? "git",
                host: scp[2] ?? "",
                port: 22,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what is wrong with an address, null when nothing is. It must not start with a dash, which git would take for an
    // option, and has no spaces or control characters.
    public static problemWithUrl(url: string): string | null {
        let result: string | null = null;

        if (url === "" || url.length > 500) {
            result = "The address of a git repository is 1 to 500 characters.";
        }
        else if (url.startsWith("-") || /[\s\u0000-\u001f]/.test(url)) {
            result = "That is not the address of a git repository.";
        }
        else if (/^[a-z][a-z0-9+.-]*::/i.test(url) || /^(git|ftp|ftps):\/\//i.test(url)) {
            result = "Use an https address, an ssh address, or a file on this machine.";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what is wrong with the name of a branch, a tag or a commit, null when nothing is (and for none at all)
    public static problemWithRef(ref: string): string | null {
        let result: string | null = null;

        if (ref !== "" && (!/^[A-Za-z0-9._/-]{1,200}$/.test(ref) || ref.startsWith("-") || ref.includes(".."))) {
            result = "A branch, tag or commit is 1 to 200 letters, digits and . _ / - , not starting with a dash.";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // quotes a text so that a shell reads it as one word
    private static quote(text: string): string {
        return `'${text.replaceAll("'", "'\"'\"'")}'`;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder that git's own files are kept in, such as the password program
    private readonly directory: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(directory: string) {
        this.directory = directory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the settings of the environment that git runs with: no settings of the machine, no questions, only the protocols
    // that are needed, and what the credential adds: the ssh command of the server, with its key and its trusted hosts
    // and nothing else of ssh, or the password program and the token for it
    public async environmentFor(authentication: GitAuthentication): Promise<Record<string, string>> {
        const result: Record<string, string> = {
            GIT_TERMINAL_PROMPT: "0",
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_ALLOW_PROTOCOL: "file:http:https:ssh",
            GIT_ASKPASS: "echo",
        };

        if (authentication.kind === "ssh") {
            result.GIT_SSH_COMMAND = [
                "ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null",
                `-o UserKnownHostsFile=${GitClient.quote(authentication.knownHostsFile)}`,
                `-i ${GitClient.quote(authentication.keyFile)} -o IdentitiesOnly=yes -o ConnectTimeout=30`,
            ].join(" ");
        }
        else if (authentication.kind === "token") {
            result.GIT_ASKPASS = await this.askpass();
            result.YARDDOG_GIT_TOKEN = authentication.token;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fetches the branch, tag or commit into the bare repository in the folder, which is made when it is not there, and
    // says which commit it is at
    public async fetch(
        mirror: string,
        url: string,
        ref: string,
        authentication: GitAuthentication,
    ): Promise<GitFetched> {
        const doesExist: boolean = await fs.access(path.join(mirror, "HEAD")).then(() => true, () => false);

        if (!doesExist) {
            await fs.mkdir(mirror, { recursive: true });
            await this.git(["init", "--bare", "--quiet", "--", mirror], authentication);
        }

        const refspec: string = await this.refspecFor(url, ref, authentication);

        await this.git(
            ["--git-dir", mirror, "fetch", "--quiet", "--depth", "1", "--force", "--no-tags", "--", url,
                `${refspec}:refs/yarddog/fetched`],
            authentication,
        );

        const commit: ProcessResult = await this.git(
            ["--git-dir", mirror, "rev-parse", "--verify", "refs/yarddog/fetched^{commit}"],
            authentication,
        );

        return { commit: commit.stdout.trim() };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the files of a commit into the folder, which must be empty or not there: as they are in the commit,
    // without the history and without .git, and without any attribute of the repository changing what is written
    public async exportTo(mirror: string, commit: string, destination: string): Promise<void> {
        const scratch: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-export-"));
        const none: GitAuthentication = { kind: "none" };
        const environment: Record<string, string> = { GIT_INDEX_FILE: path.join(scratch, "index") };

        try {
            await fs.mkdir(destination, { recursive: true });

            const base: string[] = ["--git-dir", mirror, "--work-tree", destination];

            await this.git([...base, "read-tree", commit], none, environment);
            await this.git([...base, "checkout-index", "--all", "--force"], none, environment);
        }
        finally {
            await fs.rm(scratch, {
                recursive: true,
                force: true,
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the password program, once, and returns where it is
    private async askpass(): Promise<string> {
        const result: string = path.join(this.directory, "askpass.sh");

        await fs.mkdir(this.directory, { recursive: true });
        await fs.writeFile(result, ASKPASS_SCRIPT, { mode: 0o700 });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs git with the arguments, in the settings of the credential; a failure is an error that says what git said
    private async git(
        args: string[],
        authentication: GitAuthentication,
        extraEnvironment: Record<string, string> = {},
    ): Promise<ProcessResult> {
        const result: ProcessResult = await runProcessModule.runProcess(
            "git",
            ["-c", "credential.helper=", ...args],
            {
                environment: {
                    ...await this.environmentFor(authentication),
                    ...extraEnvironment,
                },
                timeoutMs: 120000,
            },
        );

        if (result.exitCode !== 0) {
            const lines: string[] = result.stderr.trim().split("\n").filter((line) => line.trim() !== "");

            throw new Error(lines.slice(-3).join(" ") || `git ${args[0]} failed (exit code ${result.exitCode}).`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what to fetch to get the branch, tag or commit that is asked for, as the name that the remote has for it: the
    // default branch of the remote when nothing is asked for, a commit as it is, and else the branch or the tag with
    // that name, the branch when both exist
    private async refspecFor(url: string, ref: string, authentication: GitAuthentication): Promise<string> {
        let result: string = ref;

        if (ref === "") {
            const processResult: ProcessResult = await this.git(
                ["ls-remote", "--symref", "--", url, "HEAD"],
                authentication,
            );
            const symbolicRefMatch: RegExpExecArray | null = /^ref: (refs\/heads\/\S+)\s+HEAD/m.exec(
                processResult.stdout,
            );

            result = symbolicRefMatch?.[1] ?? "HEAD";
        }
        else if (!/^[0-9a-f]{40}$/i.test(ref)) {
            const processResult: ProcessResult = await this.git(
                ["ls-remote", "--", url, `refs/heads/${ref}`, `refs/tags/${ref}`],
                authentication,
            );
            const names: string[] = processResult.stdout
                .split("\n")
                .map((line) => line.split("\t")[1] ?? "")
                .filter((name) => name === `refs/heads/${ref}` || name === `refs/tags/${ref}`);

            if (names.length === 0) {
                throw new Error(`The repository has no branch or tag named "${ref}".`);
            }

            result = `refs/tags/${ref}`;

            if (names.includes(`refs/heads/${ref}`)) {
                result = `refs/heads/${ref}`;
            }
        }

        return result;
    }
}
