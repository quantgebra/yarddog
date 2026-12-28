import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as runProcessModule from "@quantgebra/workdog-runtime/utils/run-process.js";

// =====================================================================================================================
// a git repository on this machine for tests to fetch, and a working folder to commit to it and push: made with the
// files of a folder as its first commit, on the branch main
export class GitRemote {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // makes the repository, with the files of the folder in its first commit
    public static async create(root: string, name: string, files: string): Promise<GitRemote> {
        const result: GitRemote = new GitRemote(path.join(root, `${name}.git`), path.join(root, `${name}-work`));

        await fs.mkdir(result.work, { recursive: true });
        await result.git(root, "init", "--bare", "--quiet", "--initial-branch=main", result.barePath);
        await result.git(result.work, "init", "--quiet", "--initial-branch=main");
        await fs.cp(files, result.work, { recursive: true });
        await result.git(result.work, "add", "--all");
        await result.git(result.work, "commit", "--quiet", "--message", "the first commit");
        await result.git(result.work, "remote", "add", "origin", result.barePath);
        await result.git(result.work, "push", "--quiet", "origin", "main");

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the repository that is fetched
    public readonly barePath: string;
    // the folder that commits are made in
    public readonly work: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(barePath: string, work: string) {
        this.barePath = barePath;
        this.work = work;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the address of the repository, as the server fetches it
    public url(): string {
        return `file://${this.barePath}`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs git in a folder, as someone who has no settings of their own
    public async git(folder: string, ...args: string[]): Promise<string> {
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

    // -----------------------------------------------------------------------------------------------------------------
    // makes a change in the working folder, commits it and pushes it, and returns the commit
    public async commit(message: string, change: () => Promise<void>): Promise<string> {
        await change();
        await this.git(this.work, "add", "--all");
        await this.git(this.work, "commit", "--quiet", "--message", message);
        await this.git(this.work, "push", "--quiet", "origin", "main");

        return this.git(this.work, "rev-parse", "HEAD");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the commit that the repository is at now
    public async head(): Promise<string> {
        return this.git(this.work, "rev-parse", "HEAD");
    }
}
