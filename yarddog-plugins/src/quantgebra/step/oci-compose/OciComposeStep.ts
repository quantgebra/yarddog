import * as path from "node:path";
import * as url from "node:url";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { CommandUpload } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { BasicCredentials } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import {
    OciPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/oci/OciPackageRepository.ts";

const pluginDirectory: string = path.dirname(url.fileURLToPath(import.meta.url));

// =====================================================================================================================
// deploys the release's selected OCI image with the configured Compose file and a stable Compose project name
export class OciComposeStep extends Step<ReleaseSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // logical name that the project gives the package whose image is deployed
    private readonly packageAlias: string;
    // absolute path of the Compose file on the machine running the server
    private readonly composePath: string;
    // stable name under which Compose replaces the project's containers
    private readonly projectName: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, owner: StepOwner, packageAlias: string, composePath: string, projectName: string) {
        super(name, owner);
        this.packageAlias = packageAlias;
        this.composePath = composePath;
        this.projectName = projectName;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override packageAliases(): string[] {
        return [this.packageAlias];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override files(): string[] {
        return [this.composePath];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public command(release: ReleaseSubject): Command {
        const releasePackage: ReleasePackage = release.packageFor(this.packageAlias);
        const repository: OciPackageRepository = ociRepositoryOf(releasePackage);
        const environment: Record<string, string> = {
            DEPLOYMENT_IMAGE: repository.imageReference(
                releasePackage.name,
                releasePackage.version,
                releasePackage.digest ?? null,
            ),
            DEPLOYMENT_REGISTRY: repository.registryHost(),
            COMPOSE_PROJECT_NAME: this.projectName,
        };
        const secrets: string[] = [];
        const credentials: BasicCredentials | null = repository.credentials();

        if (credentials !== null) {
            environment.DEPLOYMENT_USERNAME = credentials.userName;
            environment.DEPLOYMENT_PASSWORD = credentials.password;
            secrets.push("DEPLOYMENT_PASSWORD");
        }

        const upload: CommandUpload = {
            source: this.composePath,
            destination: "compose.yaml",
        };

        return new Command(
            "bash",
            [path.join(pluginDirectory, "steps", "deploy", "step.sh")],
            environment,
            secrets,
            [upload],
        );
    }
}

// =====================================================================================================================
// the package's repository, which must be an OCI package repository
function ociRepositoryOf(releasePackage: ReleasePackage): OciPackageRepository {
    const result: PackageRepository = releasePackage.packageRepository;

    if (!(result instanceof OciPackageRepository)) {
        throw new Error(`Package repository ${result.name} is not an OCI package repository.`);
    }

    return result;
}
