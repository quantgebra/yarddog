import type { Dirent, Stats } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";

// =====================================================================================================================
// the .json files in a directory and its subdirectories, as absolute paths in a stable order; files of any other kind
// are ignored, and a directory that does not exist is an error. Tests use it to compare the files of a configuration
// before and after a tool has changed it.
export async function listJsonFiles(directory: string): Promise<string[]> {
    const root: string = path.resolve(directory);
    const stats: Stats | null = await fs.stat(root).catch(() => null);
    let isDirectory: boolean = false;

    if (stats !== null) {
        isDirectory = stats.isDirectory();
    }

    if (!isDirectory) {
        throw new Error(`Directory not found: ${root}`);
    }

    return collectJsonFiles(root);
}

// =====================================================================================================================
async function collectJsonFiles(directory: string): Promise<string[]> {
    const result: string[] = [];
    const entries: Dirent[] = await fs.readdir(directory, { withFileTypes: true });
    const sortedDirents: Dirent[] = entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of sortedDirents) {
        const entryPath: string = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            result.push(...await collectJsonFiles(entryPath));
        }
        else if (entry.name.endsWith(".json")) {
            result.push(entryPath);
        }
    }

    return result;
}
