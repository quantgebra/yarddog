import { ConfigDirectory } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigFileKind, ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";

// =====================================================================================================================
// the configuration files of a kind in a folder of fixtures and the folders below it; a folder that does not exist is
// an error, as it is for the server
export async function filesOf(directory: string, kind: ConfigFileKind): Promise<string[]> {
    const files: ConfigFiles = await new ConfigDirectory(directory).scan();

    return files.files(kind);
}
