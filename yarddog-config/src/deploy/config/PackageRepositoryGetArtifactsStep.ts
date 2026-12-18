import { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";

// =====================================================================================================================
// shared domain step for package repository artifact downloads: it downloads one package of the release, the one that
// the project calls by the logical name that the step is configured with
export abstract class PackageRepositoryGetArtifactsStep<TSubject>
    extends Step<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the logical name that the project gives the package that the step downloads
    public readonly packageAlias: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, owner: StepOwner, packageAlias: string) {
        super(name, owner);
        this.packageAlias = packageAlias;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageAliases(): string[] {
        return [this.packageAlias];
    }
}
