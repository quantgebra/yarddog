import { AuthError } from "@quantgebra/barnowl-auth/AuthError.js";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import * as oidcProviderSettingsModule from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";
import type { OidcProviderJsonType } from "@quantgebra/barnowl-auth/oidc/OidcProviderSettings.js";

// =====================================================================================================================
// what a provider's name looks like
const PROVIDER_NAME_REGEXP: RegExp = /^[a-z0-9][a-z0-9-]*$/;

// =====================================================================================================================
// what an administrator enters about a provider. Everything is text, as a form has it; the secret is only given when it
// is to be set or changed.
export type ProviderInput = {
    name: string;
    label: string;
    issuer: string;
    clientId: string;
    secret: string;
    scopes: string;
    groupsClaim: string;
    usernameClaim: string;
    nameClaim: string;
    emailClaim: string;
    logout: string;
    isInsecureHttpAllowed: boolean;
    authorizeParameters: string;
};

// =====================================================================================================================
// the provider as the settings keep it, from what an administrator entered; the secret is not part of it
export function parseProviderInput(input: ProviderInput): OidcProviderJsonType {
    const name: string = input.name.trim();
    const reservedNames: string[] = [AuthService.LOCAL, AuthService.SERVICE, AuthService.API_KEY];

    if (!PROVIDER_NAME_REGEXP.test(name)) {
        throw new AuthError(
            "invalid_request",
            "A provider is named with lower case letters, digits and dashes, starting with one.",
        );
    }

    if (reservedNames.includes(name)) {
        throw new AuthError("invalid_request", `The name "${name}" is reserved: give the provider another one.`);
    }

    let result: OidcProviderJsonType;
    const parameters: Record<string, string> = {};

    for (const line of input.authorizeParameters.split(/\r?\n/)) {
        const separator: number = line.indexOf("=");
        const text: string = line.trim();

        if (text !== "") {
            if (separator < 1) {
                throw new AuthError("invalid_request", `"${text}" is not a parameter: write it as name=value.`);
            }

            parameters[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
        }
    }

    const scopes: string[] = input.scopes.split(/\s+/).filter((scope) => scope !== "");
    const provider: Record<string, unknown> = {
        name,
        label: input.label.trim(),
        issuer: input.issuer.trim(),
        clientId: input.clientId.trim(),
        authorizeParameters: parameters,
        claims: claimsFrom(input),
        logout: input.logout,
        isInsecureHttpAllowed: input.isInsecureHttpAllowed,
    };

    if (scopes.length > 0) {
        provider.scopes = scopes;
    }

    try {
        result = oidcProviderSettingsModule.parseOidcProviderJson(provider);
    }
    catch (error) {
        throw new AuthError("invalid_request", error instanceof Error ? error.message : String(error));
    }

    return result;
}

// =====================================================================================================================
// the claims that an administrator named, leaving out the ones that were left empty, which have their usual names
function claimsFrom(input: ProviderInput): Record<string, string> {
    const result: Record<string, string> = {};
    const namedClaims: Record<string, string> = {
        groups: input.groupsClaim.trim(),
        username: input.usernameClaim.trim(),
        name: input.nameClaim.trim(),
        email: input.emailClaim.trim(),
    };

    for (const [claim, claimPath] of Object.entries(namedClaims)) {
        if (claimPath !== "") {
            result[claim] = claimPath;
        }
    }

    return result;
}
