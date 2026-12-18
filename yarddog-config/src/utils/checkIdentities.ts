import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";

// =====================================================================================================================
// what identifies one entity read from a configuration file, and the file it was read from
export type IdentifiedEntry = {
    id: string;
    name: string;
    source: string;
};

// =====================================================================================================================
// checks that the entities of one kind, such as the targets, can be told apart: no two share an id or a name. The
// first problem found is thrown, naming the files involved.
export function checkIdentities(kind: string, entries: IdentifiedEntry[]): void {
    const byId: Map<string, IdentifiedEntry> = new Map();
    const byName: Map<string, IdentifiedEntry> = new Map();

    for (const entry of entries) {
        const sameId: IdentifiedEntry | undefined = byId.get(entry.id);
        const sameName: IdentifiedEntry | undefined = byName.get(entry.name);

        if (sameId !== undefined) {
            throw new ConfigError(
                "conflict",
                `${kind} id ${entry.id} is used by both ${sameId.source} and ${entry.source}.`,
            );
        }

        if (sameName !== undefined) {
            throw new ConfigError(
                "conflict",
                `${kind} name "${entry.name}" is used by both ${sameName.source} and ${entry.source}.`,
            );
        }

        byId.set(entry.id, entry);
        byName.set(entry.name, entry);
    }
}

// =====================================================================================================================
// an id and the file it was read from, for entities whose names do not have to be told apart
export type IdentifiedSource = {
    id: string;
    source: string;
};

// =====================================================================================================================
// checks that no two entities of one kind share an id, for entities that were read from different places, such as the
// processes of several projects, where only their ids have to be told apart. The first problem found is thrown.
export function checkIds(kind: string, entries: IdentifiedSource[]): void {
    const byId: Map<string, IdentifiedSource> = new Map();

    for (const entry of entries) {
        const sameId: IdentifiedSource | undefined = byId.get(entry.id);

        if (sameId !== undefined) {
            throw new ConfigError(
                "conflict",
                `${kind} id ${entry.id} is used by both ${sameId.source} and ${entry.source}.`,
            );
        }

        byId.set(entry.id, entry);
    }
}
