import * as path from "node:path";
import * as url from "node:url";

// the folder that holds the plugins shipped in this package, one folder per vendor, for the programs that load them
export const PLUGINS_DIRECTORY: string = path.dirname(url.fileURLToPath(import.meta.url));
