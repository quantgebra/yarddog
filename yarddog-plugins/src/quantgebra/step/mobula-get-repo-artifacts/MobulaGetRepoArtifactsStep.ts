import * as path from "node:path";
import * as url from "node:url";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { BasicCredentials } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import {
    MobulaPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/mobula/MobulaPackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    PackageRepositoryGetArtifactsStep,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryGetArtifactsStep.ts";

const pluginDirectory: string = path.dirname(url.fileURLToPath(import.meta.url));

// =====================================================================================================================
// downloads and extracts one package of the release, the one that the step names, from a Mobula package repository
export class MobulaGetRepoArtifactsStep
    extends PackageRepositoryGetArtifactsStep<ReleaseSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(release: ReleaseSubject): Command {
        return new Command(
            "bash",
            [path.join(pluginDirectory, "steps", "get-repo-artifacts", "step.sh")],
            artifactVariables(release.packageFor(this.packageAlias), this.outputPath()),
            ["DOWNLOAD_PASSWORD"],
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder, relative to the target's work directory, that the package is extracted into: one for each package, so
    // that steps that download different packages do not overwrite each other
    private outputPath(): string {
        return path.join("local-artifact", this.packageAlias);
    }
}

// =====================================================================================================================
function artifactVariables(
    releasePackage: ReleasePackage,
    outputPath: string,
): Record<string, string> {
    const packageVersion: string = releasePackage.version;
    const packageRepository: PackageRepository = releasePackage.packageRepository;

    if (!(packageRepository instanceof MobulaPackageRepository)) {
        throw new Error(`Package repository ${packageRepository.name} is not a Mobula package repository.`);
    }

    const credentials: BasicCredentials = packageRepository.credentials();

    return {
        ARTIFACT_REPOSITORY_ID: packageRepository.name,
        PACKAGE_ID: releasePackage.name,
        PACKAGE_VERSION: packageVersion,
        PACKAGE_ARTIFACT_URL: packageRepository.packageUrl(releasePackage.name, packageVersion),
        ARTIFACT_OUTPUT_PATH: outputPath,
        DOWNLOAD_USERNAME: credentials.userName,
        DOWNLOAD_PASSWORD: credentials.password,
    };
}
