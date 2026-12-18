#!/usr/bin/env node
import * as fs from "node:fs";
import type { Dirent } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import * as skillsDirectoryModule from "@quantgebra/yarddog-skills/skillsDirectory.ts";

// =====================================================================================================================
// where the skills CLI writes informational output and error messages
export type SkillsToolOutput = {
    info: (line: string) => void;
    error: (line: string) => void;
};

// =====================================================================================================================
// installs or inspects the YardDog agent skills shipped in @quantgebra/yarddog-skills
export class SkillsTool {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // runs the CLI with process arguments and exits with its status code (0 on success, 1 on failure, 2 on CLI misuse)
    public static main(): void {
        const tool: SkillsTool = new SkillsTool(
            {
                info: (line: string) => console.log(line),
                error: (line: string) => console.error(line),
            },
            skillsDirectoryModule.SKILLS_DIRECTORY,
            path.join(os.homedir(), ".agents", "skills"),
        );
        const rawArgs: string[] = process.argv.slice(2);
        let args: string[] = rawArgs;

        if (rawArgs[0] === "--") {
            args = rawArgs.slice(1);
        }

        const exitCode: number = tool.run(args);
        process.exit(exitCode);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    private readonly output: SkillsToolOutput;
    private readonly skillsDirectory: string;
    private readonly defaultDestinationDirectory: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        output: SkillsToolOutput,
        skillsDirectory: string = skillsDirectoryModule.SKILLS_DIRECTORY,
        defaultDestinationDirectory: string = path.join(os.homedir(), ".agents", "skills"),
    ) {
        this.output = output;
        this.skillsDirectory = skillsDirectory;
        this.defaultDestinationDirectory = defaultDestinationDirectory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // dispatches a CLI command ("install", "list", "path", or "help") and returns its exit code
    public run(args: string[]): number {
        let result: number;
        const command: string | undefined = args[0];
        const isHelpFlag: boolean = command === "help" || command === "--help" || command === "-h";

        if (isHelpFlag) {
            result = this.help(args.slice(1));
        }
        else if (command === undefined || command === "install") {
            const installArgs: string[] = command === undefined ? [] : args.slice(1);
            result = this.install(installArgs);
        }
        else if (command === "list") {
            result = this.list(args.slice(1));
        }
        else if (command === "path") {
            result = this.printPath(args.slice(1));
        }
        else {
            result = this.misuse(`Unknown command "${command}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // prints usage help when no extra operands are passed
    private help(operands: string[]): number {
        let result: number;

        if (operands.length > 0) {
            result = this.misuse("help takes no arguments.");
        }
        else {
            for (const line of this.usage()) {
                this.output.info(line);
            }

            result = 0;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // copies every shipped YardDog skill folder into the destination skills directory (defaulting to ~/.agents/skills)
    private install(operands: string[]): number {
        let result: number;

        if (operands.length > 1) {
            result = this.misuse("install takes at most one destination directory.");
        }
        else {
            try {
                const rawDestination: string = operands[0] ?? this.defaultDestinationDirectory;
                const destinationRoot: string = path.resolve(rawDestination);
                const skillNames: string[] = this.discoverSkillNames();

                fs.mkdirSync(destinationRoot, { recursive: true });

                for (const skillName of skillNames) {
                    const sourceSkillPath: string = path.join(this.skillsDirectory, skillName);
                    const targetSkillPath: string = path.join(destinationRoot, skillName);

                    fs.rmSync(targetSkillPath, { recursive: true, force: true });
                    this.copyDirectory(sourceSkillPath, targetSkillPath);
                }

                this.output.info(
                    `Installed ${String(skillNames.length)} YardDog skill(s) (${skillNames.join(", ")}) into ${destinationRoot}.`,
                );
                result = 0;
            }
            catch (error) {
                const reason: string = error instanceof Error ? error.message : String(error);
                this.output.error(`Could not install skills: ${reason}`);
                result = 1;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists the names of the agent skills shipped in this package
    private list(operands: string[]): number {
        let result: number;

        if (operands.length > 0) {
            result = this.misuse("list takes no arguments.");
        }
        else {
            const skillNames: string[] = this.discoverSkillNames();

            for (const skillName of skillNames) {
                this.output.info(skillName);
            }

            result = 0;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // prints the filesystem path of the shipped skills folder
    private printPath(operands: string[]): number {
        let result: number;

        if (operands.length > 0) {
            result = this.misuse("path takes no arguments.");
        }
        else {
            this.output.info(this.skillsDirectory);
            result = 0;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reports invalid CLI invocation on stderr alongside usage instructions and returns exit code 2
    private misuse(message: string): number {
        this.output.error(message);

        for (const line of this.usage()) {
            this.output.error(line);
        }

        return 2;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // returns the CLI usage lines
    private usage(): string[] {
        const result: string[] = [
            "Usage: yarddog-skills <command> [options]",
            "",
            "Commands:",
            "  install [<dir>]   copy yarddog-config and yarddog-server into <dir> (default: ~/.agents/skills)",
            "  list              list the skill names shipped in this package",
            "  path              print the directory containing the shipped skill folders",
            "  help              show this text",
        ];

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds all visible skill subdirectories containing a SKILL.md file in sorted order
    private discoverSkillNames(): string[] {
        const entries: Dirent[] = fs.readdirSync(this.skillsDirectory, { withFileTypes: true });
        const result: string[] = entries
            .filter((entry) => {
                const isVisibleDirectory: boolean = entry.isDirectory() && !entry.name.startsWith(".");
                const hasSkillMarkdown: boolean =
                    isVisibleDirectory && fs.existsSync(path.join(this.skillsDirectory, entry.name, "SKILL.md"));

                return hasSkillMarkdown;
            })
            .map((entry) => entry.name)
            .sort();

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // recursively copies a skill directory while skipping hidden dotfiles
    private copyDirectory(sourceDirectory: string, destinationDirectory: string): void {
        fs.mkdirSync(destinationDirectory, { recursive: true });

        for (const entry of fs.readdirSync(sourceDirectory, { withFileTypes: true })) {
            const isHidden: boolean = entry.name.startsWith(".");

            if (!isHidden) {
                const sourcePath: string = path.join(sourceDirectory, entry.name);
                const destinationPath: string = path.join(destinationDirectory, entry.name);

                if (entry.isDirectory()) {
                    this.copyDirectory(sourcePath, destinationPath);
                }
                else if (entry.isFile()) {
                    fs.copyFileSync(sourcePath, destinationPath);
                }
            }
        }
    }
}

// =====================================================================================================================
// resolves symlinks when checking whether this module is the entry script started by Node (including npm bin symlinks)
function resolveScriptPath(filePath: string): string {
    let result: string;

    try {
        result = fs.realpathSync(filePath);
    }
    catch {
        result = path.resolve(filePath);
    }

    return result;
}

const startedFile: string | undefined = process.argv[1];
const currentFile: string = resolveScriptPath(url.fileURLToPath(import.meta.url));
let isStartedAsProgram: boolean = false;

if (startedFile !== undefined) {
    isStartedAsProgram = resolveScriptPath(startedFile) === currentFile;
}

if (isStartedAsProgram) {
    SkillsTool.main();
}
