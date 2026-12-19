import type { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigOrigin } from "@quantgebra/yarddog-runtime/deploy/ConfigOrigin.ts";

// =====================================================================================================================
// puts a configuration that is made of the given config repositories in use when it is valid, together with where it
// was read from (each repository, and the commit of a git one), and says what is wrong with it when it is not, in which
// case the one in use stays. The server provides it; the sync of config repositories never touches the configuration
// itself.
export interface ConfigurationReloader {

    // -----------------------------------------------------------------------------------------------------------------
    reload(repositories: ConfigRepositories, origins: ConfigOrigin[]): Promise<ConfigurationReport>;

    // -----------------------------------------------------------------------------------------------------------------
    loadAvailable?(repositories: ConfigRepositories, origins: ConfigOrigin[]): Promise<ConfigurationReport>;
}
