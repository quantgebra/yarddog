import type { IdentifiedEntry } from "@quantgebra/yarddog-config/utils/checkIdentities.ts";

// =====================================================================================================================
// the configuration file that each thing of one kind was read from, found by the id of the thing
export class ConfigSources {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the absolute path of the file of each thing, by its id
    private readonly files: Map<string, string>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(entries: IdentifiedEntry[] = []) {
        this.files = new Map(entries.map((entry) => [entry.id, entry.source]));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the absolute path of the file that the thing with the id was read from; null for a thing that was not read from
    // a file
    public fileOf(id: string): string | null {
        return this.files.get(id) ?? null;
    }
}
