import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";

// =====================================================================================================================
// what identifies one entity read from a configuration file, and the file it was read from
export type IdentifiedEntry = {
    id: string;
    name: string;
    source: string;
};

// =====================================================================================================================
// one read entity paired with its identity and source file
export type IdentifiedItem<TItem> = {
    item: TItem;
    entry: IdentifiedEntry;
};

// =====================================================================================================================
// an entity excluded because its id or name collided with another entity of the same kind
export type ConflictingItem<TItem> = {
    item: TItem;
    entry: IdentifiedEntry;
    problem: string;
};

// =====================================================================================================================
// valid non-colliding entities, colliding entities, and one problem message per detected collision
export type IdentityPartition<TItem> = {
    valid: IdentifiedItem<TItem>[];
    conflicts: ConflictingItem<TItem>[];
    problems: string[];
};

// =====================================================================================================================
// separates entities with unique ids and names from any that share an id or a name with another entity of the same kind
export function partitionIdentities<TItem>(kind: string, candidates: IdentifiedItem<TItem>[]): IdentityPartition<TItem> {
    const idGroups: Map<string, IdentifiedItem<TItem>[]> = new Map();
    const nameGroups: Map<string, IdentifiedItem<TItem>[]> = new Map();

    for (const candidate of candidates) {
        const byIdList: IdentifiedItem<TItem>[] = idGroups.get(candidate.entry.id) ?? [];
        byIdList.push(candidate);
        idGroups.set(candidate.entry.id, byIdList);

        const byNameList: IdentifiedItem<TItem>[] = nameGroups.get(candidate.entry.name) ?? [];
        byNameList.push(candidate);
        nameGroups.set(candidate.entry.name, byNameList);
    }

    const reasonBySource: Map<string, string> = new Map();
    const problems: string[] = [];

    for (const [id, group] of idGroups.entries()) {
        if (group.length > 1) {
            const first: IdentifiedItem<TItem> = group[0] as IdentifiedItem<TItem>;

            for (let index: number = 1; index < group.length; index++) {
                const duplicate: IdentifiedItem<TItem> = group[index] as IdentifiedItem<TItem>;
                const message: string = `${kind} id ${id} is used by both ${first.entry.source} and `
                    + `${duplicate.entry.source}.`;

                problems.push(message);
                reasonBySource.set(first.entry.source, message);
                reasonBySource.set(duplicate.entry.source, message);
            }
        }
    }

    for (const [name, group] of nameGroups.entries()) {
        if (group.length > 1) {
            const first: IdentifiedItem<TItem> = group[0] as IdentifiedItem<TItem>;

            for (let index: number = 1; index < group.length; index++) {
                const duplicate: IdentifiedItem<TItem> = group[index] as IdentifiedItem<TItem>;
                const message: string = `${kind} name "${name}" is used by both ${first.entry.source} and `
                    + `${duplicate.entry.source}.`;

                problems.push(message);

                if (!reasonBySource.has(first.entry.source)) {
                    reasonBySource.set(first.entry.source, message);
                }

                if (!reasonBySource.has(duplicate.entry.source)) {
                    reasonBySource.set(duplicate.entry.source, message);
                }
            }
        }
    }

    const valid: IdentifiedItem<TItem>[] = [];
    const conflicts: ConflictingItem<TItem>[] = [];

    for (const candidate of candidates) {
        const conflictReason: string | undefined = reasonBySource.get(candidate.entry.source);

        if (conflictReason !== undefined) {
            conflicts.push({
                item: candidate.item,
                entry: candidate.entry,
                problem: conflictReason,
            });
        }
        else {
            valid.push(candidate);
        }
    }

    const result: IdentityPartition<TItem> = {
        valid,
        conflicts,
        problems,
    };

    return result;
}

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
