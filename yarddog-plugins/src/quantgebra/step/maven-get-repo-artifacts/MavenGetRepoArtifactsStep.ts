import * as path from "node:path";
import * as url from "node:url";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { BasicCredentials } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import {
    MavenPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/maven/MavenPackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import {
    PackageRepositoryGetArtifactsStep,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryGetArtifactsStep.ts";

const pluginDirectory: string = path.dirname(url.fileURLToPath(import.meta.url));

// =====================================================================================================================
// canonical pinned package digest format stored on a release package (sha256:<64 hex characters>)
const PACKAGE_SHA256_DIGEST_REGEXP: RegExp = /^sha256:([0-9a-f]{64})$/i;

// =====================================================================================================================
// downloads, checksum-verifies, and extracts one classified Maven deployment archive
export class MavenGetRepoArtifactsStep extends PackageRepositoryGetArtifactsStep<ReleaseSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public override command(release: ReleaseSubject): Command {
        return new Command(
            "bash",
            [path.join(pluginDirectory, "steps", "get-repo-artifacts", "step.sh")],
            artifactVariables(release.packageFor(this.packageAlias), this.outputPath()),
            ["DOWNLOAD_PASSWORD"],
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder, relative to the target's work directory, that the package is extracted into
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

    if (!(packageRepository instanceof MavenPackageRepository)) {
        throw new Error(`Package repository ${packageRepository.name} is not a Maven package repository.`);
    }

    const credentials: BasicCredentials = packageRepository.credentials();
    const result: Record<string, string> = {
        ARTIFACT_REPOSITORY_ID: packageRepository.name,
        PACKAGE_ID: releasePackage.name,
        PACKAGE_VERSION: packageVersion,
        PACKAGE_ARTIFACT_URL: packageRepository.packageUrl(releasePackage.name, packageVersion),
        PACKAGE_CHECKSUM_URL: packageRepository.checksumUrl(releasePackage.name, packageVersion),
        ARTIFACT_OUTPUT_PATH: outputPath,
        DOWNLOAD_USERNAME: credentials.userName,
        DOWNLOAD_PASSWORD: credentials.password,
    };
    const rawDigest: string = (releasePackage.digest ?? "").trim();

    if (rawDigest !== "") {
        const digestMatch: RegExpExecArray | null = PACKAGE_SHA256_DIGEST_REGEXP.exec(rawDigest);
        const hexDigest: string | undefined = digestMatch?.[1];

        if (hexDigest === undefined) {
            throw new Error(
                `Package ${releasePackage.alias} (${releasePackage.name}) has an invalid SHA-256 digest `
                + `"${releasePackage.digest}".`,
            );
        }

        result.EXPECTED_PACKAGE_SHA256 = hexDigest.toLowerCase();
    }

    return result;
}
