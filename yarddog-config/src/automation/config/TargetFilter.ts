import * as z from "zod";
import { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// which targets a step runs on, by their tags: a target is selected when it has every tag in allOf, at least one tag
// in anyOf, and none of the tags in noneOf; a part that is empty or left out does not restrict anything
export const TargetFilterJsonSchema = z.strictObject({
    allOf: z.array(z.string().trim().min(1)).default([]),
    anyOf: z.array(z.string().trim().min(1)).default([]),
    noneOf: z.array(z.string().trim().min(1)).default([]),
});

export type TargetFilterJsonType = z.infer<typeof TargetFilterJsonSchema>;

// =====================================================================================================================
// selects targets by their tags; tags are compared without regard to case
export class TargetFilter {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // a filter that selects every target
    public static unrestricted(): TargetFilter {
        return new TargetFilter({
            allOf: [],
            anyOf: [],
            noneOf: [],
        });
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // tags a target must all have
    public readonly allOf: readonly string[];
    // tags of which a target must have at least one
    public readonly anyOf: readonly string[];
    // tags a target must have none of
    public readonly noneOf: readonly string[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(targetFilterJson: TargetFilterJsonType) {
        this.allOf = Target.normalizeTags(targetFilterJson.allOf);
        this.anyOf = Target.normalizeTags(targetFilterJson.anyOf);
        this.noneOf = Target.normalizeTags(targetFilterJson.noneOf);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public doesMatch(tags: readonly string[]): boolean {
        const presentTags: Set<string> = new Set(Target.normalizeTags(tags));
        const hasEveryRequiredTag: boolean = this.allOf.every((tag) => presentTags.has(tag));
        const isAnyOfUnrestricted: boolean = this.anyOf.length === 0;
        const hasOneOfTheWantedTags: boolean = this.anyOf.some((tag) => presentTags.has(tag));
        const doesSatisfyAnyOf: boolean = isAnyOfUnrestricted || hasOneOfTheWantedTags;
        const hasNoExcludedTag: boolean = !this.noneOf.some((tag) => presentTags.has(tag));
        const result: boolean = hasEveryRequiredTag && doesSatisfyAnyOf && hasNoExcludedTag;

        return result;
    }
}
