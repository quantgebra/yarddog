#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";
import { RemoteActionSchemaValidator } from "@quantgebra/workdog-plugins/validation/remote-action-schema-validator.js";
import type { ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { IdAssigner } from "@quantgebra/yarddog-config-tool/IdAssigner.ts";
import { Renamer } from "@quantgebra/yarddog-config-tool/Renamer.ts";
import type { RenamableKind } from "@quantgebra/yarddog-config-tool/Renamer.ts";
import * as pluginsDirectoryModule from "@quantgebra/yarddog-plugins/pluginsDirectory.ts";

// =====================================================================================================================
// where the tool writes: what it found, and what went wrong
export type ToolOutput = {
    info: (line: string) => void;
    error: (line: string) => void;
};

// =====================================================================================================================
// the arguments that follow a command, split into the options (--name) and the operands (everything else)
type CommandArguments = {
    options: string[];
    operands: string[];
};

// =====================================================================================================================
// the tool for people who write the configuration: it checks a configuration directory the way the server reads it,
// so that a mistake is found before it is committed, and gives the configuration files the ids that they need
export class ConfigTool {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // runs the tool as a program with the arguments it was started with, and exits with its exit code
    public static async main(): Promise<void> {
        const tool: ConfigTool = new ConfigTool(
            pluginsDirectoryModule.PLUGINS_DIRECTORY,
            {
                info: (line: string) => console.log(line),
                error: (line: string) => console.error(line),
            },
        );

        // pnpm run passes the -- that separates its own options from the script's on to the script
        const args: string[] = process.argv.slice(2);
        const programArgs: string[] = args[0] === "--" ? args.slice(1) : args;

        process.exit(await tool.run(programArgs));
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder with the plugins that the configuration is read with
    private readonly pluginsDirectory: string;
    // where the tool writes
    private readonly output: ToolOutput;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(pluginsDirectory: string, output: ToolOutput) {
        this.pluginsDirectory = pluginsDirectory;
        this.output = output;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs the command named by the first argument and returns the exit code: 0 when all is well, 1 when the
    // configuration has problems, and 2 when the command was not used correctly
    public async run(args: string[]): Promise<number> {
        let result: number;
        const command: string | undefined = args[0];
        const rest: string[] = args.slice(1);

        try {
            if (command === "validate") {
                result = await this.validate(rest);
            }
            else if (command === "assign-ids") {
                result = await this.assignIds(rest);
            }
            else if (command === "regenerate-id") {
                result = await this.regenerateIds(rest);
            }
            else if (command === "rename") {
                result = await this.rename(rest);
            }
            else if (command === undefined || command === "help") {
                result = this.help();
            }
            else {
                result = this.misuse();
            }
        }
        catch (error) {
            this.output.error(error instanceof Error ? error.message : String(error));
            result = 1;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async validate(rest: string[]): Promise<number> {
        let result: number;
        const parsedArguments: CommandArguments | null = this.parseArguments(rest, ["--fetch-actions"]);

        if (parsedArguments !== null && parsedArguments.operands.length <= 1) {
            result = await this.validateDirectory(
                parsedArguments.operands[0] ?? ".",
                parsedArguments.options.includes("--fetch-actions"),
            );
        }
        else {
            result = this.misuse();
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // splits the arguments of a command into options and operands; null when one of them is an option that the
    // command does not have
    private parseArguments(rest: string[], knownOptions: string[]): CommandArguments | null {
        let result: CommandArguments | null = null;
        const options: string[] = rest.filter((argument) => argument.startsWith("--"));
        const operands: string[] = rest.filter((argument) => !argument.startsWith("--"));
        const areAllKnown: boolean = options.every((option) => knownOptions.includes(option));

        if (areAllKnown) {
            result = {
                options,
                operands,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async validateDirectory(directoryArgument: string, shouldFetchActions: boolean): Promise<number> {
        let result: number = 0;
        const root: string = this.baseOf(directoryArgument);
        let remoteValidator: RemoteActionSchemaValidator | null = null;

        if (shouldFetchActions) {
            remoteValidator = new RemoteActionSchemaValidator();
        }

        let report: ConfigurationReport;

        try {
            report = await Configuration.check(
                this.pluginsDirectory,
                ConfigRepositories.fromPath(directoryArgument),
                remoteValidator,
            );
        }
        finally {
            if (remoteValidator !== null) {
                await remoteValidator.close();
            }
        }

        if (report.problems.length === 0) {
            const actionRepoCount: number = report.actionRepositoryCount ?? 0;
            const actionCount: number = report.actionCount ?? 0;
            const hasActions: boolean = actionRepoCount > 0 || actionCount > 0;
            let actionSummary: string = "";

            if (hasActions) {
                actionSummary = `${actionRepoCount} action repositor(ies), `
                    + `${actionCount} action(s), `;
            }

            this.output.info(
                `The configuration in ${root} is valid: ${report.targetCount} target(s), `
                + `${report.packageRepositoryCount} package repositor(ies), ${actionSummary}`
                + `${report.processCount} process(es), `
                + `${report.environmentCount} environment(s), ${report.pipelineCount} pipeline(s), `
                + `${report.projectCount} project(s).`,
            );
        }
        else {
            result = 1;

            for (const problem of report.problems) {
                this.output.error(`error: ${this.shown(problem, root)}`);
            }

            this.output.error(`The configuration in ${root} is not valid: ${report.problems.length} problem(s).`);

            if (report.problems.some((problem) => /\bid: /.test(problem))) {
                this.output.error("An id that is missing can be filled in with: config-tool assign-ids");
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder that paths are shown relative to for a command's configuration argument: the folder itself, or the
    // folder of a file that lists the config repositories
    private baseOf(argument: string): string {
        const absolutePath: string = path.resolve(argument);
        const isFile: boolean = fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile();
        let result: string = absolutePath;

        if (isFile) {
            result = path.dirname(absolutePath);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a path shown to the user relative to the configuration directory it is in, which is shorter and the same on
    // every machine
    private shown(text: string, configRoot: string): string {
        const result: string = text.split(configRoot + path.sep).join("");

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the usage as the answer to a command that was not used correctly
    private misuse(): number {
        for (const line of this.usage()) {
            this.output.error(line);
        }

        return 2;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private usage(): string[] {
        const result: string[] = [
            "Usage: config-tool <command> [<config directory or repositories file>] [options]",
            "",
            "Commands:",
            "  validate [<dir>] [--fetch-actions]",
            "                                 check the targets, package repositories, action repositories, actions,",
            "                                 processes, environments, pipelines and projects of a configuration",
            "                                 directory the way the server reads them; with --fetch-actions, also",
            "                                 fetch external npm/git action bundles to verify step inputs; exits 1 on",
            "                                 any problem",
            "  assign-ids [<dir>] [--check]   give every target, package repository, action repository, action,",
            "                                 process, environment, pipeline and project that has no id a new one;",
            "                                 with --check, only list those that lack one and exit 1 if there are any",
            "  regenerate-id <file>...        give a new id to a copied file of a thing that has an id, which shares",
            "                                 the id of the original",
            "  rename <kind> <old> <new> [<dir>]",
            "                                 rename a thing that other files name (the kinds are target,",
            "                                 package-repository, action-repository, action, process, environment and",
            "                                 pipeline) and change every reference to it by name",
            "  help                           show this text",
            "",
            "The config directory is the current directory when it is left out. It holds the configuration files, in",
            "folders as you like: what a file defines is told by its name, such as web-1.target.json,",
            "deploy.process.json, dev.environment.json, standard.pipeline.json, my-project.project.json,",
            "packrat.package-repository.json, shared.action-repository.json or deploy-app.action.json. Instead of a",
            "directory, a json file that lists several config repositories can be given (see config-repositories.json);",
            "their files are one configuration.",
        ];

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async assignIds(rest: string[]): Promise<number> {
        let result: number;
        const parsedArguments: CommandArguments | null = this.parseArguments(rest, ["--check"]);

        if (parsedArguments !== null && parsedArguments.operands.length <= 1) {
            result = await this.assignIdsInDirectory(
                parsedArguments.operands[0] ?? ".",
                parsedArguments.options.includes("--check"),
            );
        }
        else {
            result = this.misuse();
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async assignIdsInDirectory(directoryArgument: string, isCheckOnly: boolean): Promise<number> {
        let result: number = 0;
        const root: string = this.baseOf(directoryArgument);
        const repositories: ConfigRepositories = ConfigRepositories.fromPath(directoryArgument);
        const assigner: IdAssigner = new IdAssigner(repositories);
        const lackingFiles: string[] = await assigner.fillMissing(!isCheckOnly);

        for (const file of lackingFiles) {
            if (isCheckOnly) {
                this.output.error(`no id: ${this.shown(file, root)}`);
            }
            else {
                this.output.info(`gave an id to ${this.shown(file, root)}`);
            }
        }

        if (isCheckOnly && lackingFiles.length > 0) {
            result = 1;
        }
        else if (lackingFiles.length === 0) {
            const scanned: ConfigFiles = await repositories.scan();
            const hasActionFiles: boolean = scanned.files("action-repository").length > 0
                || scanned.files("action").length > 0;

            if (hasActionFiles) {
                this.output.info(
                    "Every target, package repository, action repository, action, process, environment, pipeline and "
                    + "project has an id.",
                );
            }
            else {
                this.output.info(
                    "Every target, package repository, process, environment, pipeline and project has an id.",
                );
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    private async regenerateIds(rest: string[]): Promise<number> {
        let result: number;
        const parsedArguments: CommandArguments | null = this.parseArguments(rest, []);

        if (parsedArguments !== null && parsedArguments.operands.length >= 1) {
            for (const file of parsedArguments.operands) {
                await IdAssigner.regenerate(path.resolve(file));
                this.output.info(`gave a new id to ${file}`);
            }

            result = 0;
        }
        else {
            result = this.misuse();
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renames a target, package repository, action repository, action, process, environment or pipeline and the
    // references to it; the operands are the kind, the old name, the new name and optionally the configuration directory
    private async rename(rest: string[]): Promise<number> {
        let result: number;
        const parsedArguments: CommandArguments | null = this.parseArguments(rest, []);
        const operandCount: number = parsedArguments?.operands.length ?? 0;
        const hasRightOperands: boolean = operandCount === 3 || operandCount === 4;
        const isRenamable: boolean = Renamer.isRenamableKind(parsedArguments?.operands[0] ?? "");

        if (parsedArguments !== null && hasRightOperands && isRenamable) {
            const kind: RenamableKind = parsedArguments.operands[0] as RenamableKind;
            const argument: string = parsedArguments.operands[3] ?? ".";
            const root: string = this.baseOf(argument);
            const changedFiles: string[] = await new Renamer(ConfigRepositories.fromPath(argument)).rename(
                kind,
                parsedArguments.operands[1] ?? "",
                parsedArguments.operands[2] ?? "",
            );

            for (const file of changedFiles) {
                this.output.info(`changed ${this.shown(file, root)}`);
            }

            result = 0;
        }
        else {
            result = this.misuse();
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the usage as the answer to a request for help, which is not an error
    private help(): number {
        for (const line of this.usage()) {
            this.output.info(line);
        }

        return 0;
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

// run the tool when this file is what was started, and not when another file imports it
const startedFile: string | undefined = process.argv[1];
const currentFile: string = resolveScriptPath(url.fileURLToPath(import.meta.url));
let isStartedAsProgram: boolean = false;

if (startedFile !== undefined) {
    isStartedAsProgram = resolveScriptPath(startedFile) === currentFile;
}

if (isStartedAsProgram) {
    await ConfigTool.main();
}
