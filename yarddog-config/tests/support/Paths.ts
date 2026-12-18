import * as path from "node:path";
import * as url from "node:url";

// where things are in this repository, worked out from the location of this file so that tests do not depend on the
// folder they are started from or on how deep they sit in the tests folder

// the root of the workspace
export const REPOSITORY_ROOT: string = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..", "..", "..");
// the configuration used by tests: folders of valid and of broken configuration files
export const FIXTURES_DIRECTORY: string = path.join(REPOSITORY_ROOT, "yarddog-config", "tests", "fixtures");
// the complete and valid configuration among the fixtures
export const CONFIG_FIXTURES_DIRECTORY: string = path.join(FIXTURES_DIRECTORY, "config");
// the plugins shipped with the server
export const PLUGINS_DIRECTORY: string = path.join(REPOSITORY_ROOT, "yarddog-plugins", "src");
