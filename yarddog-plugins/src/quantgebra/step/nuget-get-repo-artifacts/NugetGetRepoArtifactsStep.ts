import * as path from "node:path";
import * as url from "node:url";
import { Command } from "@quantgebra/workdog-config/execution/command.js";
import type { BasicCredentials } from "@quantgebra/workdog-config/execution/credential-source.js";
import {
    NugetPackageRepository,
} from "../../package-repository/nuget/NugetPackageRepository.js";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/packages/ReleaseSubject.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import {
    PackageRepositoryGetArtifactsStep,
} from "@quantgebra/yarddog-config/packages/PackageRepositoryGetArtifactsStep.ts";

const NUGET_GET_REPO_ARTIFACTS_SCRIPT_PATH: string = url.fileURLToPath(
    new URL("../../../../scripts/nuget-get-repo-artifacts.sh", import.meta.url),
);

// =====================================================================================================================
// downloads and extracts one package of the release, the one that the step names, from a NuGet package repository
export class NugetGetRepoArtifactsStep
    extends PackageRepositoryGetArtifactsStep<ReleaseSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(release: ReleaseSubject): Command {
        const result: Command = new Command(
            "bash",
            [NUGET_GET_REPO_ARTIFACTS_SCRIPT_PATH],
            artifactVariables(release.packageFor(this.packageAlias), this.outputPath()),
            ["DOWNLOAD_PASSWORD"],
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder, relative to the target's work directory, that the package is extracted into: one for each package, so
    // that steps that download different packages do not overwrite each other
    private outputPath(): string {
        return path.join("local-artifact", this.packageAlias);
    }
}

// =====================================================================================================================
// builds the environment variables passed to the NuGet artifact download script
function artifactVariables(
    releasePackage: ReleasePackage,
    outputPath: string,
): Record<string, string> {
    const packageVersion: string = releasePackage.version;
    const packageRepository: PackageRepository = releasePackage.packageRepository;

    if (!(packageRepository instanceof NugetPackageRepository)) {
        throw new Error(`Package repository ${packageRepository.name} is not a NuGet package repository.`);
    }

    const credentials: BasicCredentials = packageRepository.credentials();
    const result: Record<string, string> = {
        ARTIFACT_REPOSITORY_ID: packageRepository.name,
        PACKAGE_ID: releasePackage.name,
        PACKAGE_VERSION: packageVersion,
        PACKAGE_ARTIFACT_URL: packageRepository.packageUrl(releasePackage.name, packageVersion),
        ARTIFACT_OUTPUT_PATH: outputPath,
        DOWNLOAD_USERNAME: credentials.userName,
        DOWNLOAD_PASSWORD: credentials.password,
    };

    return result;
}
