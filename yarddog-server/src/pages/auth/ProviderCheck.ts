import { OidcProvider } from "@quantgebra/barnowl-auth/oidc/OidcProvider.js";
import type { OidcProviderSettings } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";

// =====================================================================================================================
// whether a provider could be reached with what the settings say, and what went wrong when it could not
export type ProviderCheck = {
    hasWorked: boolean;
    message: string;
};

// =====================================================================================================================
// finds out whether the provider can be used with what the settings say about it: that it can be reached at its
// address and that its secret is there. It asks the provider, so it is made outside any transaction, with the
// settings read before it. It does not log anybody in.
export async function checkProvider(name: string, settings: OidcProviderSettings | undefined): Promise<ProviderCheck> {
    let result: ProviderCheck = {
        hasWorked: false,
        message: `There is no provider named "${name}".`,
    };

    if (settings !== undefined) {
        try {
            await new OidcProvider(settings).check();
            result = {
                hasWorked: true,
                message: `${settings.label} answered at ${settings.issuer}.`,
            };
        }
        catch (error) {
            result = {
                hasWorked: false,
                message: error instanceof Error ? error.message : String(error),
            };
        }
    }

    return result;
}
