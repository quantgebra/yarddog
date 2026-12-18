import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import type { Dirent, Stats } from "node:fs";
import * as path from "node:path";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";

// =====================================================================================================================
// a package repository that is a folder of the server's machine, laid out as <folder>/<package>/<version>/, where a
// version is a folder that holds whatever files make up that version of the package. Nothing logs in to it.
export class DirectoryPackageRepository extends PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // absolute path of the folder that holds a folder for each package
    public readonly directory: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(id: string, name: string, directory: string) {
        super(id, name);
        this.directory = directory;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds out whether the folder of the repository is there and can be read
    public override async check(): Promise<void> {
        const cannotRead: string = `The folder ${this.directory} of package repository ${this.name} cannot be read.`;
        let stats: Stats;

        try {
            stats = await fs.stat(this.directory);
        }
        catch {
            throw new Error(cannotRead);
        }

        if (!stats.isDirectory()) {
            throw new Error(`${this.directory}, the folder of package repository ${this.name}, is not a folder.`);
        }

        try {
            await fs.access(this.directory, fs.constants.R_OK | fs.constants.X_OK);
        }
        catch {
            throw new Error(cannotRead);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the versions of the package, which are the names of the folders in its folder, sorted so that numbers in them
    // compare as numbers (0.10.0 after 0.9.0); a package that has no folder yet has no versions
    public override async packageVersions(packageName: string): Promise<string[]> {
        const packageDirectory: string = path.join(this.directory, checkFolderName(packageName, "package name"));
        let entries: Dirent[] = [];

        try {
            entries = await fs.readdir(packageDirectory, { withFileTypes: true });
        }
        catch (error) {
            const isMissing: boolean = (error as NodeJS.ErrnoException).code === "ENOENT";

            if (!isMissing) {
                throw error;
            }
        }

        const result: string[] = entries
            .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
            .map((entry) => entry.name)
            .sort((left, right) => left.localeCompare(right, "en", { numeric: true }));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder that holds the given version of the package; one that is not there is an error that names it. It
    // does not wait, because a step asks for it while it makes its command.
    public versionDirectory(packageName: string, version: string): string {
        const result: string = path.join(
            this.directory,
            checkFolderName(packageName, "package name"),
            checkFolderName(version, "package version"),
        );
        let isDirectory: boolean = false;

        try {
            isDirectory = fsSync.statSync(result).isDirectory();
        }
        catch {
            isDirectory = false;
        }

        if (!isDirectory) {
            throw new Error(`Package repository ${this.name} has no version ${version} of ${packageName}.`);
        }

        return result;
    }
}

// =====================================================================================================================
// a package name or a version is one folder name, so that it can never lead out of the repository's folder
function checkFolderName(value: string, what: string): string {
    const hasSeparator: boolean = value.includes("/") || value.includes("\\");
    const hasControlCharacter: boolean = /[\x00-\x1f]/.test(value);
    const isHidden: boolean = value.startsWith(".");
    const isBlank: boolean = value.trim() === "";
    const isUnsafe: boolean = isBlank || hasSeparator || hasControlCharacter || isHidden;

    if (isUnsafe) {
        throw new Error(`"${value}" is not a ${what} that a folder can have.`);
    }

    return value;
}
