import * as z from "zod";
import {
    NugetPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/nuget/NugetPackageRepository.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import {
    PackageRepository,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type {
    PackageRepositoryJsonType,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// the instance configuration of a NuGet v3 package repository: where it is, and the name of the credential that it logs
// in with, which the server keeps and an administrator enters in its user interface. A repository that names none uses
// the credential that has the name of the repository, written with lower case letters, digits and dashes.
const NugetConfigSchema = z.strictObject({
    url: z.string().trim().min(1),
    credential: z.string().trim().regex(/^[a-z0-9][a-z0-9-]*$/, "lower case letters, digits and dashes").optional(),
});

type NugetConfig = z.infer<typeof NugetConfigSchema>;

// =====================================================================================================================
// the "nuget" package repository type: a NuGet v3 feed (such as PackRat's /nuget/<repo>/v3/index.json)
export class NugetPackageRepositoryPlugin extends PackageRepositoryPlugin<NugetConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the package repository's instance configuration
    public readonly configSchema: z.ZodType<NugetConfig> = NugetConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(packageRepositoryJson: PackageRepositoryJsonType, config: NugetConfig): PackageRepository {
        const result: NugetPackageRepository = new NugetPackageRepository(
            packageRepositoryJson.id,
            packageRepositoryJson.name,
            config.url,
            config.credential ?? PackageRepository.defaultCredentialName(packageRepositoryJson.name),
        );

        return result;
    }
}
