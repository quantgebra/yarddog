import * as z from "zod";
import { ConfigError } from "@quantgebra/workdog-config/core/config-error.js";
import * as requiredStringModule from "@quantgebra/workdog-config/core/required-string.js";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";

// =====================================================================================================================
// the package a project deploys, as written in project.json: its name, and the name of the package repository
// that holds it
export const PackageJsonSchema = z.looseObject({
    name: z.string().trim().min(1),
    packageRepository: z.string().trim().min(1),
});

export type PackageJsonType = z.infer<typeof PackageJsonSchema>;

// =====================================================================================================================
// conceptually: a package is an artifact name plus the package repository it is located at, and has many versions
export class Package {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // creates the package from its representation in a project file, in the package repository that it names, which
    // must be one of the given package repositories. The package repository is looked up by its name here, when the
    // package is read, and not later when it is needed, so a name that no package repository has is a problem of
    // reading the project.
    public static read(
        packageJson: PackageJsonType,
        packageRepositories: PackageRepositoryRegistry,
    ): Package {
        const packageName: string = requiredStringModule.requiredString(packageJson.name, "package name");
        const packageRepositoryName: string = requiredStringModule.requiredString(
            packageJson.packageRepository,
            `package ${packageName} packageRepository`,
        );

        if (!packageRepositories.hasByName(packageRepositoryName)) {
            throw new ConfigError(
                "missing",
                `Package ${packageName} uses unknown package repository ${packageRepositoryName}. `
                + `Known package repositories: ${packageRepositories.describeNames()}.`,
            );
        }

        return new Package(packageName, packageRepositories.getByName(packageRepositoryName));
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // artifact name within the package repository
    public name: string;
    // package repository the artifact is stored in, found by name when the package was read
    public packageRepository: PackageRepository;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, packageRepository: PackageRepository) {
        this.name = name;
        this.packageRepository = packageRepository;
    }
}
