import * as url from "node:url";

// the folder that holds the agent skills shipped in this package, one subfolder per skill (with SKILL.md), for the
// server and tools that distribute them
export const SKILLS_DIRECTORY: string = url.fileURLToPath(new URL("../../skills", import.meta.url));
