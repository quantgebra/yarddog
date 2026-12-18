import * as z from "zod";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { TargetFilter, TargetFilterJsonSchema } from "@quantgebra/yarddog-config/automation/config/TargetFilter.ts";

// =====================================================================================================================
// what a step may know about the process it belongs to. Step owns this interface and Process implements it, so a step
// can refer to its process without the two modules importing each other.
export interface StepOwner {

    // human readable name of the process
    readonly name: string;
    // absolute path of the process file the process was read from
    readonly path: string;
    // root folder of the config repository that holds the process file, when known, which step paths cannot leave
    readonly rootDirectory?: string | null | undefined;
}

// =====================================================================================================================
// one step as written in a process file: its name, which of the targets it is given it runs on (all of them when left
// out), the step plugin, and that plugin's own configuration
export const StepJsonSchema = z.strictObject({
    name: z.string().trim().min(1),
    targets: TargetFilterJsonSchema.prefault({}),
    plugin: z.string().trim().min(1),
    instance: z.record(z.string(), z.unknown()).optional(),
});

export type StepJsonType = z.infer<typeof StepJsonSchema>;

// =====================================================================================================================
// one configured step of a process; each kind of step is a subclass, created by its step plugin, that works out what
// to run. TSubject is what the steps of a process are run for.
export abstract class Step<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // human readable name, also used to name the step's log folder
    public name: string;
    // selects, by tag, the targets the step runs on among those a run is given; the step plugin sets it when it
    // creates the step from its file, and a step that is made some other way runs on every target
    public targetFilter: TargetFilter = TargetFilter.unrestricted();
    // the process the step belongs to; its path is the process file whose folder holds the files the step refers to
    public readonly owner: StepOwner;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, owner: StepOwner) {
        this.name = name;
        this.owner = owner;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the logical names of the packages of the project's releases that the step uses, so that reading a project can
    // check that it declares them; a step that uses no package has none
    public packageAliases(): string[] {
        return [];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the files and folders (absolute paths; a folder stands for everything inside it) that the step needs to run, so
    // that a release can keep a copy of them; a step that needs none has none
    public files(): string[] {
        return [];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the targets among those given that the step runs on, in the order they were given
    public targetsIn(pool: readonly Target[]): Target[] {
        return pool.filter((target) => this.targetFilter.doesMatch(target.tags));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the command the step runs for a subject; anything more complex belongs in the script the command calls
    public abstract command(subject: TSubject): Command;
}
