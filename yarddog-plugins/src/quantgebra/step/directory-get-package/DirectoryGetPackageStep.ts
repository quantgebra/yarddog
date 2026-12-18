import * as path from "node:path";
import * as url from "node:url";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import {
    DirectoryPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/directory/DirectoryPackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    PackageRepositoryGetArtifactsStep,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryGetArtifactsStep.ts";

const pluginDirectory: string = path.dirname(url.fileURLToPath(import.meta.url));

// =====================================================================================================================
// puts one package of the release, the one that the step names, from a directory package repository into a folder of
// the run on the target: the executor of the target copies the version's folder there (with scp for an ssh target)
// before the step's script, which only lists what came, starts
export class DirectoryGetPackageStep extends PackageRepositoryGetArtifactsStep<ReleaseSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(release: ReleaseSubject): Command {
        const releasePackage: ReleasePackage = release.packageFor(this.packageAlias);
        const repository: DirectoryPackageRepository = directoryRepositoryOf(releasePackage);
        const upload: CommandUpload = {
            source: repository.versionDirectory(releasePackage.name, releasePackage.version),
            destination: this.outputPath(),
        };
        const variables: Record<string, string> = {
            ARTIFACT_REPOSITORY_ID: repository.name,
            PACKAGE_ID: releasePackage.name,
            PACKAGE_VERSION: releasePackage.version,
            ARTIFACT_OUTPUT_PATH: this.outputPath(),
        };

        return new Command(
            "bash",
            [path.join(pluginDirectory, "steps", "report-package", "step.sh")],
            variables,
            [],
            [upload],
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder, relative to the run's folder, that the package is put into: one for each package, so that steps that
    // fetch different packages do not overwrite each other
    private outputPath(): string {
        return `local-artifact/${this.packageAlias}`;
    }
}

// =====================================================================================================================
// the package's repository, which must be a directory package repository
function directoryRepositoryOf(releasePackage: ReleasePackage): DirectoryPackageRepository {
    const result: PackageRepository = releasePackage.packageRepository;

    if (!(result instanceof DirectoryPackageRepository)) {
        throw new Error(`Package repository ${result.name} is not a directory package repository.`);
    }

    return result;
}
