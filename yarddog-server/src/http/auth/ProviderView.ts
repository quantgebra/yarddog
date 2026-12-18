import type { EntityManager } from "@mikro-orm/core";
import { OidcProviderRecord } from "@quantgebra/barnowl-auth/oidc/OidcProviderRecord.js";
import type { OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import { ProviderGroupRecord } from "@quantgebra/barnowl-auth/ProviderGroupRecord.js";
import { RoleMappingRecord } from "@quantgebra/barnowl-rbac/RoleMappingRecord.js";

// =====================================================================================================================
// per-provider group counts from observed logins and configured role mappings
type ProviderGroupCounts = {
    seenGroupCount: number;
    mappedGroupCount: number;
    unmappedGroupCount: number;
};

// =====================================================================================================================
// a provider as the page shows it, with whether its secret is there now (never the secret) and its group mapping counts
export type ProviderView = {
    name: string;
    label: string;
    issuer: string;
    clientId: string;
    isSecretPresent: boolean;
    scopes: string;
    groupsClaim: string;
    usernameClaim: string;
    nameClaim: string;
    emailClaim: string;
    logout: string;
    isInsecureHttpAllowed: boolean;
    authorizeParameters: string;
    seenGroupCount: number;
    mappedGroupCount: number;
    unmappedGroupCount: number;
    hasSeenGroups: boolean;
    hasUnmappedGroups: boolean;
};

// =====================================================================================================================
// the providers as they are now, for an administrator to look at, read in the caller's transaction
export async function listProviderViews(entityManager: EntityManager): Promise<ProviderView[]> {
    const records: OidcProviderRecord[] = await OidcProviderRecord.listAll(entityManager);
    const seenGroups: ProviderGroupRecord[] = await ProviderGroupRecord.listAll(entityManager);
    const mappings: RoleMappingRecord[] = await RoleMappingRecord.listAll(entityManager);
    const result: ProviderView[] = records.map((record) => describeProvider(
        record,
        countGroupsForProvider(record.id, seenGroups, mappings),
    ));

    return result;
}

// =====================================================================================================================
// counts seen, mapped, and unmapped groups for a single OIDC provider
function countGroupsForProvider(
    providerId: string,
    seenGroups: ProviderGroupRecord[],
    mappings: RoleMappingRecord[],
): ProviderGroupCounts {
    const mappedNames: Set<string> = new Set(
        mappings
            .filter((mapping) => mapping.providerId === providerId)
            .map((mapping) => mapping.providerGroup),
    );
    const seenForProvider: ProviderGroupRecord[] = seenGroups.filter((group) => group.providerId === providerId);
    const unmappedGroupCount: number = seenForProvider.filter((group) => !mappedNames.has(group.name)).length;
    const result: ProviderGroupCounts = {
        seenGroupCount: seenForProvider.length,
        mappedGroupCount: mappedNames.size,
        unmappedGroupCount,
    };

    return result;
}

// =====================================================================================================================
// the way that a provider is shown, with whether it has a secret and its group mapping counts
function describeProvider(record: OidcProviderRecord, counts: ProviderGroupCounts): ProviderView {
    const provider: OidcProviderSettings = record.toSettings();
    const result: ProviderView = {
        name: provider.name,
        label: provider.label,
        issuer: provider.issuer,
        clientId: provider.clientId,
        isSecretPresent: record.hasSecret(),
        scopes: provider.scopes.join(" "),
        groupsClaim: provider.claims.groups,
        usernameClaim: provider.claims.username,
        nameClaim: provider.claims.name,
        emailClaim: provider.claims.email,
        logout: provider.logout,
        isInsecureHttpAllowed: provider.isInsecureHttpAllowed,
        authorizeParameters: Object.entries(provider.authorizeParameters)
            .map(([name, value]) => `${name}=${value}`)
            .join("\n"),
        seenGroupCount: counts.seenGroupCount,
        mappedGroupCount: counts.mappedGroupCount,
        unmappedGroupCount: counts.unmappedGroupCount,
        hasSeenGroups: counts.seenGroupCount > 0,
        hasUnmappedGroups: counts.unmappedGroupCount > 0,
    };

    return result;
}
