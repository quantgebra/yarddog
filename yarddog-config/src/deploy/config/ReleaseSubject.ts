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
// what the steps that deploy packages need to know about what they deploy: the version of the release, and its
// packages, found by the logical name that the project gives them. The server's Release has exactly these, so these
// steps, which live in plugins, do not depend on Release or on anything else in the server.
export interface ReleaseSubject {

    // the version of the release, which is a label that the people who made it chose
    readonly version: string;

    // -----------------------------------------------------------------------------------------------------------------
    // the package of the release that the project calls by the logical name; a name that the project does not have
    // fails
    packageFor(alias: string): ReleasePackage;
}
