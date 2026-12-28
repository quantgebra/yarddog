import type { RoleView } from "@quantgebra/barnowl-rbac/RoleService.js";

// =====================================================================================================================
// a role that can be chosen in a list on a page
export type RoleOptionView = {
    name: string;
    isSelected: boolean;
};

// =====================================================================================================================
// the roles to choose from in a list that has several choices: the ones that administrators made and then the ones
// that the server made, with how many rows of the list show without it scrolling, and what to call the list for a
// person who cannot see it
export type RoleChoicesView = {
    roleOptions: RoleOptionView[];
    generatedOptions: RoleOptionView[];
    hasGeneratedOptions: boolean;
    roleListSize: number;
    selectLabel: string | null;
};

// =====================================================================================================================
// the roles to choose from, with the ones that are given selected
export function choicesOf(roles: RoleView[], selectedRoleNames: string[], label: string | null): RoleChoicesView {
    const option: (role: RoleView) => RoleOptionView = (role: RoleView) => ({
        name: role.name,
        isSelected: selectedRoleNames.includes(role.name),
    });
    const ownRoleOptions: RoleOptionView[] = roles.filter((role) => !role.isGenerated).map(option);
    const generatedRoleOptions: RoleOptionView[] = roles.filter((role) => role.isGenerated).map(option);

    return {
        roleOptions: ownRoleOptions,
        generatedOptions: generatedRoleOptions,
        hasGeneratedOptions: generatedRoleOptions.length > 0,
        roleListSize: Math.min(ownRoleOptions.length + generatedRoleOptions.length, 5),
        selectLabel: label,
    };
}
