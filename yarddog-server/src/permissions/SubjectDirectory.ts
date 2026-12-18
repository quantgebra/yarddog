import type { SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";

// =====================================================================================================================
// one subject that a grant can be limited to: its id, and what it is called, for people to pick it by
export type SubjectChoice = {
    id: string;
    label: string;
};

// =====================================================================================================================
// where the subjects that grants are limited to are known: the projects and environments, which are in the
// configuration and not in the database. The settings use it to offer them and to refuse an id that is not one.
export interface SubjectDirectory {

    // -----------------------------------------------------------------------------------------------------------------
    // the subjects of a kind that there are now, by name
    subjectsOf(kind: SubjectKind): SubjectChoice[];
}
