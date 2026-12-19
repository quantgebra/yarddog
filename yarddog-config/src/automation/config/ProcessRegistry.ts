import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import type { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import * as checkIdentitiesModule from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import type {
    IdentifiedEntry,
    IdentifiedItem,
    IdentityPartition,
} from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import * as inspectBrokenFileModule from "@quantgebra/yarddog-config/utils/inspectBrokenFile.ts";
import type { BrokenFileSummary } from "@quantgebra/yarddog-config/utils/inspectBrokenFile.ts";
import { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";

// =====================================================================================================================
// a process file that failed validation or conflicted with another, kept so the UI can show it as disabled
export type BrokenProcess = {
    id: string | null;
    name: string;
    file: string;
    stepCount: number;
    problem: string;
};

// =====================================================================================================================
// the valid processes alongside any broken process definitions and their error messages
export type ProcessRegistryReading<TSubject> = {
    registry: ProcessRegistry<TSubject>;
    broken: BrokenProcess[];
    problems: string[];
};

// =====================================================================================================================
// the processes of the configuration, held in name order and looked up by name or by id. A project names the processes
// that it uses, and the automation server can run any of them, with or without a project.
export class ProcessRegistry<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given process files into a registry. A failure names the file, and no two processes may share an id or
    // a name.
    public static async read<TSubject>(
        context: Pick<AutomationContext<TSubject>, "stepPluginRegistry">,
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<ProcessRegistry<TSubject>> {
        const processes: Process<TSubject>[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const process: Process<TSubject> = await Process.read(context, file, rootOf(file));

            entries.push({
                id: process.id,
                name: process.name,
                source: file,
            });
            processes.push(process);
        }

        checkIdentitiesModule.checkIdentities("Process", entries);

        return new ProcessRegistry(processes, new ConfigSources(entries));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid process file and isolates broken or colliding process files
    public static async readAvailable<TSubject>(
        context: Pick<AutomationContext<TSubject>, "stepPluginRegistry">,
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<ProcessRegistryReading<TSubject>> {
        const candidates: IdentifiedItem<Process<TSubject>>[] = [];
        const broken: BrokenProcess[] = [];
        const problems: string[] = [];

        for (const file of files) {
            try {
                const process: Process<TSubject> = await Process.read(context, file, rootOf(file));

                candidates.push({
                    item: process,
                    entry: {
                        id: process.id,
                        name: process.name,
                        source: file,
                    },
                });
            }
            catch (error) {
                const rawProblem: string = error instanceof Error ? error.message : String(error);
                const summary: BrokenFileSummary = await inspectBrokenFileModule.inspectBrokenFile(file, "process");

                problems.push(`processes: ${rawProblem}`);
                broken.push({
                    id: summary.id,
                    name: summary.name,
                    file,
                    stepCount: summary.stepCount,
                    problem: inspectBrokenFileModule.describeEntityProblem(file, error),
                });
            }
        }

        const partition: IdentityPartition<Process<TSubject>> = checkIdentitiesModule.partitionIdentities(
            "Process",
            candidates,
        );

        for (const conflictProblem of partition.problems) {
            problems.push(`processes: ${conflictProblem}`);
        }

        for (const conflict of partition.conflicts) {
            broken.push({
                id: conflict.item.id,
                name: conflict.item.name,
                file: conflict.entry.source,
                stepCount: conflict.item.steps.length,
                problem: conflict.problem,
            });
        }

        broken.sort((left, right) => left.name.localeCompare(right.name));

        const registry: ProcessRegistry<TSubject> = new ProcessRegistry(
            partition.valid.map((validItem) => validItem.item),
            new ConfigSources(partition.valid.map((validItem) => validItem.entry)),
        );
        const result: ProcessRegistryReading<TSubject> = {
            registry,
            broken,
            problems,
        };

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // every process, sorted by name
    private readonly processes: Process<TSubject>[];
    // the files that the things were read from
    public readonly sources: ConfigSources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(processes: Process<TSubject>[], sources: ConfigSources = new ConfigSources()) {
        this.processes = [...processes].sort((a, b) => a.name.localeCompare(b.name));
        this.sources = sources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every process, sorted by name
    public all(): Process<TSubject>[] {
        return [...this.processes];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasByName(processName: string): boolean {
        return this.processes.some((process) => process.name === processName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasById(processId: string): boolean {
        return this.processes.some((process) => process.id === processId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the process with the given name, which is how a project refers to a process; a name that no process has fails,
    // listing the processes there are
    public getByName(processName: string): Process<TSubject> {
        const result: Process<TSubject> | undefined = this.processes.find((item) => item.name === processName);

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown process "${processName}". Known processes: ${this.describeNames()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the process with the given id, which is how records refer to a process; an id that no process has fails, listing
    // the processes there are
    public getById(processId: string): Process<TSubject> {
        const result: Process<TSubject> | undefined = this.processes.find((item) => item.id === processId);

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown process id "${processId}". Known processes: ${this.describeAll()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the processes, for error messages about a name
    public describeNames(): string {
        return this.processes.map((process) => process.name).join(", ") || "none";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the processes as name (id), for error messages about an id
    public describeAll(): string {
        return this.processes.map((process) => `${process.name} (${process.id})`).join(", ") || "none";
    }
}
