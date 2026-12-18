import * as z from "zod";
import {
    MavenPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/maven/MavenPackageRepository.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import {
    PackageRepository,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type {
    PackageRepositoryJsonType,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// a Maven repository URL, server-held credential, and the classified archive used for deployment
const MavenConfigSchema = z.strictObject({
    url: z.string().trim().min(1),
    credential: z.string().trim().regex(/^[a-z0-9][a-z0-9-]*$/, "lower case letters, digits and dashes").optional(),
    classifier: z.string().trim().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/).optional(),
    extension: z.string().trim().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/).optional(),
});

type MavenConfig = z.infer<typeof MavenConfigSchema>;

// =====================================================================================================================
// the "maven" package repository type: deployment archives read through the Maven repository protocol
export class MavenPackageRepositoryPlugin extends PackageRepositoryPlugin<MavenConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the package repository's instance configuration
    public readonly configSchema: z.ZodType<MavenConfig> = MavenConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(packageRepositoryJson: PackageRepositoryJsonType, config: MavenConfig): PackageRepository {
        return new MavenPackageRepository(
            packageRepositoryJson.id,
            packageRepositoryJson.name,
            config.url,
            config.credential ?? PackageRepository.defaultCredentialName(packageRepositoryJson.name),
            config.classifier ?? "bin",
            config.extension ?? "zip",
        );
    }
}
