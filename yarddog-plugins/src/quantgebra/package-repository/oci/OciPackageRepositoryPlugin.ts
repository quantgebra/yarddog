import * as z from "zod";
import {
    OciPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/oci/OciPackageRepository.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import type {
    PackageRepository,
    PackageRepositoryJsonType,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// an OCI registry origin, a required version-tag pattern, an optional credential (omission means anonymous access), and
// an optional webUi hint ("auto" detects ghcr.io and PackRat host/repository names automatically)
const OciConfigSchema = z.strictObject({
    url: z.string().trim().min(1),
    tagPattern: z.string().trim().min(1).refine(isUsableRegExp, "a usable regular expression"),
    credential: z.string().trim().regex(/^[a-z0-9][a-z0-9-]*$/, "lower case letters, digits and dashes").optional(),
    webUi: z.enum(["auto", "packrat", "ghcr", "none"]).default("auto"),
});

type OciConfig = z.infer<typeof OciConfigSchema>;

// =====================================================================================================================
// the "oci" package repository type: OCI image tags exposed as package versions through the Docker Registry API
export class OciPackageRepositoryPlugin extends PackageRepositoryPlugin<OciConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // shape of the package repository's strict instance configuration
    public readonly configSchema: z.ZodType<OciConfig> = OciConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(packageRepositoryJson: PackageRepositoryJsonType, config: OciConfig): PackageRepository {
        return new OciPackageRepository(
            packageRepositoryJson.id,
            packageRepositoryJson.name,
            config.url,
            config.tagPattern,
            config.credential ?? null,
            config.webUi,
        );
    }
}

// =====================================================================================================================
// zod reports an invalid pattern as a configuration problem rather than letting the repository constructor fail later
function isUsableRegExp(value: string): boolean {
    let result: boolean = true;

    try {
        new RegExp(value);
    }
    catch {
        result = false;
    }

    return result;
}
