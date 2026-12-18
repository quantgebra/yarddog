import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// whether a package repository can be used now, as far as the server can tell without asking it: whatever it needs that
// is not part of the configuration but is kept by the server, such as the credential that it logs in with. A release or
// a deployment is refused before it begins when a package repository that it uses is not ready, with what to do about
// it, and not left to fail when the package is fetched.
export interface PackageRepositoryReadiness {

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps the package repository from being used now, written for the person who asked; null when nothing does,
    // or when there is nothing to check for this kind of package repository
    problemOf(repository: PackageRepository): string | null;
}
