import * as z from "zod";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import type { CredentialSource } from "@quantgebra/workdog-config/execution/credential-source.js";
import { OptionalReadmePathJsonSchema } from "@quantgebra/workdog-config/loading/entity-readme.js";
import type { EntityReadme } from "@quantgebra/workdog-config/loading/entity-readme.js";

// =====================================================================================================================
// one package repository as written in a file under package-repositories/: its id, its name, the package repository
// plugin and that plugin's own configuration. Projects refer to a package repository by its name.
export const PackageRepositoryJsonSchema = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1),
    readme: OptionalReadmePathJsonSchema,
    plugin: z.string().trim().min(1),
    instance: z.record(z.string(), z.unknown()).optional(),
});

export type PackageRepositoryJsonType = z.infer<typeof PackageRepositoryJsonSchema>;

// =====================================================================================================================
// a place packages are stored; subclasses implement version listing for their kind of repository
export class PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the name of the credential that a package repository uses when its configuration names none: the name of the
    // repository with every run of characters that is not a lower case letter or a digit made a dash, and none at the
    // ends, since a credential is named with lower case letters, digits and dashes
    public static defaultCredentialName(repositoryName: string): string {
        let result: string = "credential";
        const sanitizedName: string = repositoryName
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");

        if (sanitizedName !== "") {
            result = sanitizedName;
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the secrets that the repository needs are kept, which the server gives it when the configuration is put in
    // use; null before that, and for a server that has nowhere to keep them
    protected credentialSource: CredentialSource | null = null;
    // identifier that never changes, so renaming the repository does not lose its history
    public readonly id: string;
    // name that project.json uses to refer to the repository; unique among repositories
    public readonly name: string;
    // optional attached Markdown documentation read from <stem>.package-repository.md or an explicit "readme" path
    public readme: EntityReadme | null = null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(id: string, name: string) {
        this.id = id;
        this.name = name;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // says where the secrets of the repository are kept
    public useCredentials(source: CredentialSource | null): void {
        this.credentialSource = source;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name of the credential that the repository logs in with, null for a repository that needs none
    public credentialName(): string | null {
        return null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds out whether the repository can be used with what it has: it is asked a question that needs its credential,
    // and is an error that says what is wrong when that cannot be answered
    public async check(): Promise<void> {
        throw new ConfigError("invalid", `Repository ${this.name} cannot be checked.`);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // intentional: not abstract as some repos will be allowed to not have a packageVersions method
    public async packageVersions(packageName: string): Promise<string[]> {
        throw new ConfigError("invalid", `Repository ${this.name} cannot list versions for ${packageName}.`);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async getLatestPackageVersion(packageName: string): Promise<string> {
        const versions: string[] = await this.packageVersions(packageName);
        const result: string | undefined = versions[versions.length - 1];

        if (!result) {
            throw new ConfigError("invalid", `Package ${packageName} has no versions.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves an optional immutable content digest (such as sha256:<64 hex>) for a package version; null for
    // repositories that do not address artifacts by manifest digest
    public async resolvePackageDigest(_packageName: string, _packageVersion: string): Promise<string | null> {
        return null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // optional browser UI URL for the repository's own catalog page (such as PackRat's /maven-ui, /nuget-ui, /oci-ui)
    public repositoryWebUrl(): string | null {
        return null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // optional browser UI URL for one package's detail page in the upstream repository
    public packageWebUrl(_packageName: string): string | null {
        return null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // optional browser UI URL for one specific package version or tag in the upstream repository
    public packageVersionWebUrl(_packageName: string, _packageVersion: string): string | null {
        return null;
    }
}
