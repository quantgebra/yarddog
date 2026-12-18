import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import type { ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";

// =====================================================================================================================
// where the id of a json file is, found without parsing the file so that the rest of it can be left exactly as written
type IdPlace = {
    // the id's value, a quoted string, begins at start and ends before end; both are -1 when the file has no id
    start: number;
    end: number;
};

// =====================================================================================================================
// whether a file has an id that is only a gap to fill, an id that is already there, or no id at all
export type IdState = "missing" | "empty" | "present";

// =====================================================================================================================
// gives the targets, package repositories, processes, environments and projects of a configuration directory their
// ids. It edits the text of a file in place and touches nothing else in it: its layout, its order and its
// comments-by-convention stay as the author wrote them, so that the change a pull request shows is only the id.
export class IdAssigner {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // whether a file's text has an id, an empty one, or none; text that is not a json object is an error
    public static stateOf(text: string): IdState {
        const parsedJson: unknown = JSON.parse(text);

        if (typeof parsedJson !== "object" || parsedJson === null || Array.isArray(parsedJson)) {
            throw new Error("it is not a json object.");
        }

        let result: IdState = "missing";
        const id: unknown = (parsedJson as Record<string, unknown>).id;

        if (typeof id === "string") {
            result = id.trim() === "" ? "empty" : "present";
        }
        else if (id !== undefined) {
            result = "present";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text with the given id as its id: an empty or existing id is replaced where it stands, and a missing one is
    // added as the first property, indented like the others
    public static withId(text: string, id: string): string {
        let result: string;
        const place: IdPlace = IdAssigner.findId(text);
        const quotedId: string = JSON.stringify(id);

        if (place.start !== -1) {
            result = text.slice(0, place.start) + quotedId + text.slice(place.end);
        }
        else {
            result = IdAssigner.insertFirstProperty(text, `"id": ${quotedId}`);
        }

        IdAssigner.stateOf(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the position of the value of the top-level "id" of a json document, by walking over its text: strings are skipped
    // whole, and only a key at the top level of the outermost object counts, so an "id" nested deeper is never taken
    private static findId(text: string): IdPlace {
        const result: IdPlace = {
            start: -1,
            end: -1,
        };
        let depth: number = 0;
        let index: number = 0;
        let isKeyExpected: boolean = false;

        while (index < text.length && result.start === -1) {
            const character: string = text.charAt(index);

            if (character === "\"") {
                const stringEnd: number = IdAssigner.endOfString(text, index);
                const isTopLevelKey: boolean = depth === 1 && isKeyExpected;

                if (isTopLevelKey && text.slice(index + 1, stringEnd) === "id") {
                    const colon: number = IdAssigner.skipWhitespace(text, stringEnd + 1);
                    const valueStart: number = IdAssigner.skipWhitespace(text, colon + 1);
                    const hasValue: boolean = text.charAt(colon) === ":" && text.charAt(valueStart) === "\"";

                    if (hasValue) {
                        result.start = valueStart;
                        result.end = IdAssigner.endOfString(text, valueStart) + 1;
                    }
                }

                isKeyExpected = false;
                index = stringEnd + 1;
            }
            else {
                if (character === "{" || character === "[") {
                    depth++;
                    isKeyExpected = character === "{";
                }
                else if (character === "}" || character === "]") {
                    depth--;
                    isKeyExpected = false;
                }
                else if (character === ",") {
                    isKeyExpected = depth === 1;
                }

                index++;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the index of the quote that ends the string that begins with the quote at the given index
    private static endOfString(text: string, quoteIndex: number): number {
        let result: number = quoteIndex + 1;

        while (result < text.length && text.charAt(result) !== "\"") {
            if (text.charAt(result) === "\\") {
                result++;
            }

            result++;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the index of the first character at or after the given index that is not white space
    private static skipWhitespace(text: string, fromIndex: number): number {
        let result: number = fromIndex;

        while (result < text.length && /\s/.test(text.charAt(result))) {
            result++;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text with a new first property in its outermost object, laid out like the properties that follow it
    private static insertFirstProperty(text: string, property: string): string {
        let result: string;
        const open: number = text.indexOf("{");
        const newline: string = text.includes("\r\n") ? "\r\n" : "\n";
        const nextPosition: number = IdAssigner.skipWhitespace(text, open + 1);
        const isEmptyObject: boolean = text.charAt(nextPosition) === "}";
        const gap: string = text.slice(open + 1, nextPosition);

        if (isEmptyObject) {
            result = `${text.slice(0, open + 1)}${newline}  ${property}${newline}${text.slice(nextPosition)}`;
        }
        else if (gap.includes("\n")) {
            // the properties are on lines of their own, so the new one gets the indentation of the first of them
            const indentation: string = gap.slice(gap.lastIndexOf("\n") + 1);

            result = `${text.slice(0, open + 1)}${newline}${indentation}${property},${text.slice(open + 1)}`;
        }
        else {
            result = `${text.slice(0, open + 1)} ${property},${text.slice(open + 1)}`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // gives the file a new id in place of the one it has, for a target, environment or project that was copied from
    // another and so shares its id
    public static async regenerate(file: string): Promise<void> {
        const text: string = await fs.readFile(file, "utf8");

        await fs.writeFile(file, IdAssigner.withId(text, crypto.randomUUID()));
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the configuration directory whose files are given ids
    private readonly configRepositories: ConfigRepositories;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(configRepositories: ConfigRepositories) {
        this.configRepositories = configRepositories;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the files that need an id: every configuration file in the directory, the files of each kind together, in the
    // order targets, package repositories, processes, environments, projects
    public async files(): Promise<string[]> {
        const files: ConfigFiles = await this.configRepositories.scan();

        return files.all();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the files that have no id or an empty one, and with `write` also gives each of them a new id. A file that cannot
    // be read as json is an error naming it, and nothing after it is touched.
    public async fillMissing(shouldWrite: boolean): Promise<string[]> {
        const result: string[] = [];

        for (const file of await this.files()) {
            const text: string = await fs.readFile(file, "utf8");
            let state: IdState;

            try {
                state = IdAssigner.stateOf(text);
            }
            catch (error) {
                const reason: string = error instanceof Error ? error.message : String(error);

                throw new Error(`${file}: ${reason}`);
            }

            if (state !== "present") {
                if (shouldWrite) {
                    await fs.writeFile(file, IdAssigner.withId(text, crypto.randomUUID()));
                }

                result.push(file);
            }
        }

        return result;
    }

}
