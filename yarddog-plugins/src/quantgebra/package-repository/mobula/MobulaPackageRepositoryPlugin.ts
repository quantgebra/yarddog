import * as z from "zod";
import {
    MobulaPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/mobula/MobulaPackageRepository.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import {
    PackageRepository,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type {
    PackageRepositoryJsonType,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// the instance configuration of a Mobula package repository: where it is, and the name of the credential that it logs
// in with, which the server keeps and an administrator enters in its user interface. A repository that names none uses
// the credential that has the name of the repository, written with lower case letters, digits and dashes.
const MobulaConfigSchema = z.strictObject({
    url: z.string().trim().min(1),
    credential: z.string().trim().regex(/^[a-z0-9][a-z0-9-]*$/, "lower case letters, digits and dashes").optional(),
});

type MobulaConfig = z.infer<typeof MobulaConfigSchema>;

// =====================================================================================================================
// the "mobula" package repository type: a Mobula artifact repository read through its NuGet endpoints
export class MobulaPackageRepositoryPlugin extends PackageRepositoryPlugin<MobulaConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the package repository's instance configuration
    public readonly configSchema: z.ZodType<MobulaConfig> = MobulaConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(packageRepositoryJson: PackageRepositoryJsonType, config: MobulaConfig): PackageRepository {
        return new MobulaPackageRepository(
            packageRepositoryJson.id,
            packageRepositoryJson.name,
            config.url,
            config.credential ?? PackageRepository.defaultCredentialName(packageRepositoryJson.name),
        );
    }
}
