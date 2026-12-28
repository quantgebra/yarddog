import type { AutomationSubject } from "@quantgebra/workdog-config/automation/automation-subject.js";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// one package of a release: the logical name that the project and its steps use for it, the package itself, the version
// that the release has of it, and an optional immutable content digest (such as sha256:<64 hex>)
export type ReleasePackage = {
    alias: string;
    name: string;
    packageRepository: PackageRepository;
    version: string;
    digest?: string | null | undefined;
};

// =====================================================================================================================
// what the steps that deploy packages and run actions need to know about what they deploy: the version of the release,
// its packages by logical alias, and the AutomationSubject bindings (credentials, YARDDOG_* variables, prior STEP_OUTPUT
// values, and reusable action resolution)
export interface ReleaseSubject extends AutomationSubject {

    // the version of the release, which is a label that the people who made it chose
    readonly version: string;

    // -----------------------------------------------------------------------------------------------------------------
    // the package of the release that the project calls by the logical name; a name that the project does not have
    // fails
    packageFor(alias: string): ReleasePackage;
}

// =====================================================================================================================
// converts a project package alias (such as "web-api" or "app.core") into its uppercase snake-case environment variable
// segment ("WEB_API", "APP_CORE") for YARDDOG_PACKAGE_<ALIAS>_* subject variables
export function toPackageVariableSegment(alias: string): string {
    const sanitized: string = alias
        .trim()
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .toUpperCase();
    const startsWithDigit: boolean = /^[0-9]/.test(sanitized);
    let result: string = sanitized;

    if (result === "") {
        result = "PACKAGE";
    }
    else if (startsWithDigit) {
        result = `_${result}`;
    }

    return result;
}
