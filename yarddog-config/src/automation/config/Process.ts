import * as z from "zod";
import type { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import * as readJsonFileModule from "@quantgebra/yarddog-config/utils/readJsonFile.ts";
import type { StepPlugin } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { Step, StepJsonSchema } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// a process file: its id, its name, and the ordered steps it runs, each of which says which targets it runs on
export const ProcessJsonSchema = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1),
    steps: z.array(StepJsonSchema),
});

export type ProcessJsonType = z.infer<typeof ProcessJsonSchema>;

// =====================================================================================================================
// the ordered list of steps run against a subject; each step is created with the process as its owner, so a process
// starts out empty and the steps are added to it as they are read
export class Process<TSubject> implements StepOwner {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads a process file and creates the process with its steps, each through the step plugin that it names
    public static async read<TSubject>(
        context: Pick<AutomationContext<TSubject>, "stepPluginRegistry">,
        filePath: string,
        rootDirectory: string | null = null,
    ): Promise<Process<TSubject>> {
        const processJson: ProcessJsonType = await readJsonFileModule.readJsonFile(
            filePath,
            ProcessJsonSchema,
        );
        const result: Process<TSubject> = new Process(
            processJson.id,
            processJson.name,
            filePath,
            rootDirectory,
        );

        for (const stepJson of processJson.steps) {
            const plugin: StepPlugin<TSubject, unknown> = context.stepPluginRegistry.get(stepJson.plugin);

            result.addStep(plugin.createStepFromJson(stepJson, result));
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier that never changes, so renaming the process does not lose its history
    public readonly id: string;
    // human-readable name, unique among all the processes, since a project refers to a process by it
    public readonly name: string;
    // absolute path of the process file the process was read from
    public readonly path: string;
    // root folder of the config repository that holds the process file, when known
    public readonly rootDirectory: string | null;
    // steps in execution order
    public readonly steps: Step<TSubject>[] = [];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(id: string, name: string, path: string, rootDirectory: string | null = null) {
        this.id = id;
        this.name = name;
        this.path = path;
        this.rootDirectory = rootDirectory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public addStep(step: Step<TSubject>): void {
        this.steps.push(step);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the steps that select no target among those given, so that a run with those targets can be refused before it
    // starts
    public stepsWithoutTargets(pool: readonly Target[]): Step<TSubject>[] {
        return this.steps.filter((step) => step.targetsIn(pool).length === 0);
    }
}
