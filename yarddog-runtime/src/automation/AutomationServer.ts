import type { EntityManager } from "@mikro-orm/core";
import { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import { ProcessRunRecorder } from "@quantgebra/yarddog-runtime/automation/ProcessRunRecorder.ts";
import { ProcessRunner } from "@quantgebra/yarddog-runtime/automation/ProcessRunner.ts";
import { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import type { StepPluginRegistry } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";

// =====================================================================================================================
// where the automation server finds what it is made of
export type AutomationServerConfig = {
    pluginsDirectory: string;
    targetFiles: string[];
    processFiles: string[];
};

// =====================================================================================================================
// where the automation server finds the step plugins, the targets and the processes at the moment that it needs them:
// an object whose properties may change over time, such as a configuration that is read again while the server runs
export type AutomationSource<TSubject> = {
    readonly stepPlugins: StepPluginRegistry<TSubject>;
    readonly targets: TargetRegistry;
    readonly processes: ProcessRegistry<TSubject>;
};

// =====================================================================================================================
// everything needed to run processes: the step plugins that processes are read with, the targets they run on, the
// processes of the configuration, and the runner that runs them. It stands on its own and works for a subject of any
// type; a server built on top of it, such as the deploy server, creates one for its own subject type and keeps a
// reference to it. The plugins, targets and processes are asked of its source each time, so they are the current ones.
export class AutomationServer<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // loads the step plugins, reads the given target and process files through them, and creates the
    // runner, which records its runs with the given entity manager. The database behind it must hold the run record
    // tables.
    public static async create<TSubject>(
        config: AutomationServerConfig,
        entityManager: EntityManager,
    ): Promise<AutomationServer<TSubject>> {
        const context: AutomationContext<TSubject> = await AutomationContext.load<TSubject>(config.pluginsDirectory);
        const targets: TargetRegistry = await TargetRegistry.read(context, config.targetFiles);
        const processes: ProcessRegistry<TSubject> = await ProcessRegistry.read(context, config.processFiles);
        const processRunRecorder: ProcessRunRecorder = new ProcessRunRecorder(entityManager);

        return new AutomationServer(
            {
                stepPlugins: context.stepPluginRegistry,
                targets,
                processes,
            },
            new ProcessRunner(processRunRecorder),
        );
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the plugins, the targets and the processes are found
    private readonly source: AutomationSource<TSubject>;
    // runs a request's process on its targets
    public readonly processRunner: ProcessRunner;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(source: AutomationSource<TSubject>, processRunner: ProcessRunner) {
        this.source = source;
        this.processRunner = processRunner;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the step plugins that processes are read with
    public get stepPlugins(): StepPluginRegistry<TSubject> {
        return this.source.stepPlugins;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the targets
    public get targets(): TargetRegistry {
        return this.source.targets;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the processes
    public get processes(): ProcessRegistry<TSubject> {
        return this.source.processes;
    }
}
