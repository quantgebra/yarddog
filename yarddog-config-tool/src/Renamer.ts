import * as fs from "node:fs/promises";
import type { ConfigFileKind, ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { JsonStrings } from "@quantgebra/yarddog-config-tool/JsonStrings.ts";
import type { JsonStringPlace } from "@quantgebra/yarddog-config-tool/JsonStrings.ts";

// =====================================================================================================================
// the kinds of thing that other config files refer to by name, and so that can be renamed with their references
export type RenamableKind =
    | "target"
    | "package-repository"
    | "action-repository"
    | "action"
    | "process"
    | "environment"
    | "pipeline";

// =====================================================================================================================
// one change to a file: the string value at start, up to end, is replaced
type Edit = {
    start: number;
    end: number;
};

// =====================================================================================================================
// renames a target, package repository, action repository, local action, process, environment or pipeline and every
// reference to it, in one go. The files are edited in place, string by string, so that nothing else in them changes.
export class Renamer {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // whether a kind is one that can be renamed
    public static isRenamableKind(kind: string): kind is RenamableKind {
        const kinds: string[] = [
            "target",
            "package-repository",
            "action-repository",
            "action",
            "process",
            "environment",
            "pipeline",
        ];
        const result: boolean = kinds.includes(kind);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text with the given strings replaced by the new name, as a json string
    private static replaced(text: string, edits: Edit[], newName: string): string {
        let result: string = text;
        const quotedName: string = JSON.stringify(newName);

        // from the last to the first, so that a replacement does not move the ones still to be made
        const editsFromLast: Edit[] = [...edits].sort((a, b) => b.start - a.start);

        for (const edit of editsFromLast) {
            result = result.slice(0, edit.start) + quotedName + result.slice(edit.end);
        }

        JSON.parse(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the kind of configuration file that refers by name to things of a kind
    private static referringKind(kind: RenamableKind): ConfigFileKind {
        let result: ConfigFileKind = "project";

        if (kind === "target") {
            result = "environment";
        }
        else if (kind === "action-repository" || kind === "action") {
            result = "process";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where the references to a kind of thing are in the files that make them: the keys on the way to the string, with
    // a number standing for the position in a list and an asterisk for any key
    private static referencePaths(kind: RenamableKind): (string | number)[][] {
        let result: (string | number)[][];

        if (kind === "target") {
            result = [["targets", 0]];
        }
        else if (kind === "package-repository") {
            result = [["packages", "*", "packageRepository"]];
        }
        else if (kind === "action-repository") {
            result = [["steps", 0, "instance", "repository"]];
        }
        else if (kind === "action") {
            result = [["steps", 0, "instance", "action"]];
        }
        else if (kind === "process") {
            result = [["processes", "*"]];
        }
        else if (kind === "environment") {
            result = [["stages", "*"]];
        }
        else {
            result = [["pipeline"]];
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the keys on the way to a string fit a path from referencePaths
    private static doesFit(path: (string | number)[], pattern: (string | number)[]): boolean {
        let result: boolean = path.length === pattern.length;

        for (let index: number = 0; result && index < pattern.length; index++) {
            const wantedStep: string | number | undefined = pattern[index];
            const actualStep: string | number | undefined = path[index];

            if (typeof wantedStep === "number") {
                result = typeof actualStep === "number";
            }
            else if (wantedStep === "*") {
                result = typeof actualStep === "string";
            }
            else {
                result = actualStep === wantedStep;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks whether stepIndex in a parsed process JSON document invokes a local action (no "repository" key on
    // step.instance)
    private static isLocalActionStepAt(parsedDocument: unknown, stepIndex: number): boolean {
        let result: boolean = false;

        if (isPlainRecord(parsedDocument) && Array.isArray(parsedDocument.steps)) {
            const stepEntry: unknown = parsedDocument.steps[stepIndex];

            if (isPlainRecord(stepEntry) && isPlainRecord(stepEntry.instance)) {
                result = !("repository" in stepEntry.instance);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the strings in a file's text that are the top-level "name" (when isForName is true) or a reference to the kind
    private static placesIn(kind: RenamableKind, text: string, isForName: boolean): JsonStringPlace[] {
        const allPlaces: JsonStringPlace[] = JsonStrings.find(text);
        let parsedDocument: unknown = null;

        if (!isForName && kind === "action") {
            parsedDocument = JSON.parse(text);
        }

        const result: JsonStringPlace[] = allPlaces.filter((place) => {
            let isMatch: boolean;

            if (isForName) {
                isMatch = place.path.length === 1 && place.path[0] === "name";
            }
            else {
                isMatch = Renamer.referencePaths(kind).some((pattern) => Renamer.doesFit(place.path, pattern));

                if (isMatch && kind === "action") {
                    const stepIndex: string | number | undefined = place.path[1];
                    isMatch = typeof stepIndex === "number" && Renamer.isLocalActionStepAt(parsedDocument, stepIndex);
                }
            }

            return isMatch;
        });

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the config repositories whose files are edited
    private readonly configRepositories: ConfigRepositories;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(configRepositories: ConfigRepositories) {
        this.configRepositories = configRepositories;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // renames the thing of the kind that has the old name, and changes each reference to it. Nothing is written unless
    // every file could be edited. The files that changed are returned, as absolute paths.
    public async rename(kind: RenamableKind, oldName: string, newName: string): Promise<string[]> {
        const trimmedName: string = newName.trim();

        if (trimmedName === "") {
            throw new Error("The new name must not be empty.");
        }

        const changes: Map<string, string> = new Map();
        const definitions: string[] = [];
        const scannedFiles: ConfigFiles = await this.configRepositories.scan();

        for (const file of scannedFiles.files(kind)) {
            const text: string = await fs.readFile(file, "utf8");
            const names: JsonStringPlace[] = Renamer.placesIn(kind, text, true);

            if (names.some((place) => place.value === trimmedName)) {
                throw new Error(`There is already a ${kind} named "${trimmedName}", in ${file}.`);
            }

            const oldNamePlaces: JsonStringPlace[] = names.filter((place) => place.value === oldName);

            if (oldNamePlaces.length > 0) {
                definitions.push(file);
                changes.set(file, Renamer.replaced(text, oldNamePlaces, trimmedName));
            }
        }

        if (definitions.length === 0) {
            throw new Error(`There is no ${kind} named "${oldName}".`);
        }

        if (definitions.length > 1) {
            throw new Error(`More than one ${kind} is named "${oldName}": ${definitions.join(", ")}.`);
        }

        for (const file of scannedFiles.files(Renamer.referringKind(kind))) {
            const text: string = await fs.readFile(file, "utf8");
            const references: JsonStringPlace[] = Renamer.placesIn(kind, text, false)
                .filter((place) => place.value === oldName);

            if (references.length > 0) {
                changes.set(file, Renamer.replaced(text, references, trimmedName));
            }
        }

        for (const [file, text] of changes) {
            await fs.writeFile(file, text);
        }

        const result: string[] = [...changes.keys()];

        return result;
    }
}

// =====================================================================================================================
// narrows an unknown parsed JSON value to a non-array plain object record
function isPlainRecord(value: unknown): value is Record<string, unknown> {
    const result: boolean = typeof value === "object" && value !== null && !Array.isArray(value);

    return result;
}
