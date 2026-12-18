import * as path from "node:path";
import * as z from "zod";
import {
    DirectoryPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/directory/DirectoryPackageRepository.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type {
    PackageRepositoryJsonType,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// the instance configuration of a directory package repository: the absolute path of its folder on the server's machine
const DirectoryConfigSchema = z.strictObject({
    path: z.string().trim().refine((value) => path.isAbsolute(value), "an absolute path"),
});

type DirectoryConfig = z.infer<typeof DirectoryConfigSchema>;

// =====================================================================================================================
// the "directory" package repository type: packages kept in a folder of the server's machine as <package>/<version>/
export class DirectoryPackageRepositoryPlugin extends PackageRepositoryPlugin<DirectoryConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the package repository's instance configuration
    public readonly configSchema: z.ZodType<DirectoryConfig> = DirectoryConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(packageRepositoryJson: PackageRepositoryJsonType, config: DirectoryConfig): PackageRepository {
        return new DirectoryPackageRepository(
            packageRepositoryJson.id,
            packageRepositoryJson.name,
            path.normalize(config.path),
        );
    }
}
