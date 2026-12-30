import type { ActionRepository } from "@quantgebra/workdog-config/actions/action-repository.js";
import type { ActionRepositoryRegistry } from "@quantgebra/workdog-config/actions/action-repository-registry.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { ProcessRegistry } from "@quantgebra/workdog-config/automation/process-registry.js";
import type { BasicCredentials } from "@quantgebra/workdog-config/execution/credential-source.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import type { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import { CredentialStore } from "@quantgebra/workdog-runtime/credentials/credential-store.js";
import type { CredentialKind, StoredCredential } from "@quantgebra/workdog-runtime/credentials/credential-store.js";
import { GitClient } from "@quantgebra/workdog-runtime/git/git-client.js";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/environments/EnvironmentRegistry.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import type {
    PackageRepositoryRegistry,
} from "@quantgebra/yarddog-config/packages/PackageRepositoryRegistry.ts";
import * as stepSecretsModule from "@quantgebra/yarddog-config/environments/StepSecrets.ts";
import type {
    PackageRepositoryReadiness,
} from "@quantgebra/yarddog-runtime/deploy/PackageRepositoryReadiness.ts";
import type { SecretReadiness } from "@quantgebra/yarddog-runtime/deploy/SecretReadiness.ts";
import { CredentialError } from "./CredentialError.js";

// =====================================================================================================================
// where the service finds what needs credentials, which is replaced when the configuration is
export type CredentialNeedsSource = {
    readonly packageRepositories: PackageRepositoryRegistry;
    readonly environments: EnvironmentRegistry;
    readonly targets: TargetRegistry;
    readonly actionRepositories?: ActionRepositoryRegistry | undefined;
    readonly processes?: ProcessRegistry<unknown> | undefined;
};

// =====================================================================================================================
// what an administrator enters about a credential: its kind, and for a login the user name and the password, for a
// value the value. A password or a value is left empty when a credential is changed and it is to stay.
export type CredentialInput = {
    name: string;
    kind: CredentialKind;
    userName: string;
    password: string;
    value: string;
};

// =====================================================================================================================
// a credential as the page shows it, with what needs it
export type CredentialView = {
    name: string;
    kind: CredentialKind;
    userName: string | null;
    updatedAt: Date;
    usedBy: string[];
};

// =====================================================================================================================
// something in the configuration that needs a credential: which kind of thing, what it is called, the credential that
// it names, and whether that has been added in the kind that is needed
export type CredentialNeed = {
    owner: string;
    kind: CredentialKind;
    credentialName: string;
    isPresent: boolean;
    isWrongKind: boolean;
    repositoryName: string | null;
};

// =====================================================================================================================
// the credentials, and what the configuration needs of them
export type CredentialsView = {
    credentials: CredentialView[];
    needs: CredentialNeed[];
};

// =====================================================================================================================
// whether a package repository could be used with its credential, and what went wrong when it could not
export type RepositoryCheck = {
    hasWorked: boolean;
    message: string;
};

// =====================================================================================================================
// what the configuration asks for: the owner as it is said ("package repository artifacts"), the kind of credential
// that it needs, and the package repository when it can be tried
type Reference = {
    owner: string;
    kind: CredentialKind;
    credentialName: string;
    repositoryName: string | null;
};

// =====================================================================================================================
// the secrets of the server that are not keys, which administrators enter in the user interface: the logins that
// package repositories use, and the values that environments, targets, action repositories and steps reference
export class CredentialService implements PackageRepositoryReadiness, SecretReadiness {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // what a kind of credential is called when it is the thing that something needs
    private static noun(kind: CredentialKind): string {
        let result: string = "secret";

        if (kind === "login") {
            result = "credential";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a kind of credential with the word before it, for saying that one was added as the wrong kind
    private static article(kind: CredentialKind): string {
        let result: string = "a secret value";

        if (kind === "login") {
            result = "a login";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether an ActionRepository's configured credential lives in CredentialStore rather than SshKeyStore
    private static doesUseCredentialStore(repository: ActionRepository): boolean {
        let result: boolean = false;

        if (repository.credentialName !== null) {
            const isSshGit: boolean = repository.type === "git"
                && GitClient.kindOf(repository.url ?? "") === "ssh";
            result = !isSshGit;
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the credentials are kept
    private readonly credentialStore: CredentialStore;
    // the configuration in use, which says what needs credentials
    private readonly source: CredentialNeedsSource;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(credentialStore: CredentialStore, source: CredentialNeedsSource) {
        this.credentialStore = credentialStore;
        this.source = source;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a named value secret is present as a value credential, present as the wrong kind, or missing
    public secretValueStatus(secretName: string): "ready" | "wrong_kind" | "missing" {
        let result: "ready" | "wrong_kind" | "missing" = "missing";
        const foundKind: CredentialKind | null = this.credentialStore.kindOf(secretName);

        if (foundKind === "value") {
            result = "ready";
        }
        else if (foundKind !== null) {
            result = "wrong_kind";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps the package repository from being used now: the credential that it names has not been added
    public problemOf(repository: PackageRepository): string | null {
        let result: string | null = null;
        const credentialName: string | null = repository.credentialName();

        if (credentialName !== null) {
            result = this.problemWith(`package repository "${repository.name}"`, "login", credentialName);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps the environment, targets, and process steps/action repositories from being given their secrets now
    public secretProblemsOf(
        environment: Environment,
        targets: readonly Target[],
        process?: Process<unknown> | undefined,
    ): string[] {
        const result: string[] = [];
        const owners: { owner: string; names: string[] }[] = [
            {
                owner: `environment "${environment.name}"`,
                names: environment.secretNames(),
            },
            ...targets.map((target) => ({
                owner: `target "${target.name}"`,
                names: target.secretNames(),
            })),
        ];

        if (process !== undefined) {
            for (const step of process.steps) {
                const stepSecretNames: string[] = stepSecretsModule.secretNamesInStep(step);

                if (stepSecretNames.length > 0) {
                    owners.push({
                        owner: `step "${step.name}" of process "${process.name}"`,
                        names: stepSecretNames,
                    });
                }
            }
        }

        for (const { owner, names } of owners) {
            for (const name of names) {
                const problem: string | null = this.problemWith(owner, "value", name);

                if (problem !== null && !result.includes(problem)) {
                    result.push(problem);
                }
            }
        }

        if (process !== undefined && this.source.actionRepositories !== undefined) {
            const actionRepoNames: string[] = stepSecretsModule.actionRepositoryNamesInProcess(process);

            for (const repoName of actionRepoNames) {
                if (this.source.actionRepositories.hasByName(repoName)) {
                    const actionRepo: ActionRepository = this.source.actionRepositories.getByName(repoName);

                    if (
                        CredentialService.doesUseCredentialStore(actionRepo)
                        && actionRepo.credentialName !== null
                    ) {
                        const foundKind: CredentialKind | null = this.credentialStore.kindOf(
                            actionRepo.credentialName,
                        );

                        if (foundKind === null) {
                            const problem: string = `The action repository "${actionRepo.name}" needs the secret `
                                + `"${actionRepo.credentialName}", which has not been added: an administrator adds it `
                                + "on the Credentials page.";

                            if (!result.includes(problem)) {
                                result.push(problem);
                            }
                        }
                    }
                }
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the credentials and what needs them, for an administrator to look at
    public async view(): Promise<CredentialsView> {
        const references: Reference[] = this.references();
        const storedCredentials: StoredCredential[] = await this.credentialStore.list();
        const result: CredentialsView = {
            credentials: storedCredentials.map((credential) => ({
                ...credential,
                usedBy: references
                    .filter(
                        (reference) => reference.credentialName === credential.name
                            && reference.kind === credential.kind,
                    )
                    .map((reference) => reference.owner),
            })),
            needs: references.map((reference) => {
                const foundKind: CredentialKind | null = this.credentialStore.kindOf(reference.credentialName);

                return {
                    ...reference,
                    isPresent: foundKind === reference.kind,
                    isWrongKind: foundKind !== null && foundKind !== reference.kind,
                };
            }),
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds a credential, or changes the one with the name
    public async save(input: CredentialInput, isAdding: boolean): Promise<void> {
        const name: string = input.name.trim();
        const existingKind: CredentialKind | null = this.credentialStore.kindOf(name);

        if (!CredentialStore.CREDENTIAL_NAME_REGEXP.test(name)) {
            throw new CredentialError(
                "invalid_request",
                "A credential is named with lower case letters, digits and dashes, starting with one, up to 63 "
                + "characters.",
            );
        }

        if (isAdding && existingKind !== null) {
            throw new CredentialError("conflict", `There is already a credential named "${name}".`);
        }

        if (!isAdding && existingKind === null) {
            throw new CredentialError("not_found", `There is no credential named "${name}".`);
        }

        if (!isAdding && existingKind !== null) {
            const isChangingKind: boolean = input.kind !== existingKind;

            if (isChangingKind) {
                const users: string[] = this.usersOf(name, existingKind);

                if (users.length > 0) {
                    throw new CredentialError(
                        "conflict",
                        `The credential "${name}" is used by the ${users.join(", ")}, which could not be used without `
                        + "it.",
                    );
                }
            }
        }

        const isRequiringSecret: boolean = isAdding || existingKind !== input.kind;

        await this.write(name, input.kind, input, isRequiringSecret);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes a credential, unless something in the configuration still uses it in the kind that it was saved as
    public async remove(name: string): Promise<void> {
        const kind: CredentialKind | null = this.credentialStore.kindOf(name);

        if (kind === null) {
            throw new CredentialError("not_found", `There is no credential named "${name}".`);
        }

        const users: string[] = this.usersOf(name, kind);

        if (users.length > 0) {
            throw new CredentialError(
                "conflict",
                `The credential "${name}" is used by the ${users.join(", ")}, which could not be used without it.`,
            );
        }

        await this.credentialStore.delete(name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the package repository a question that needs its credential
    public async checkRepository(repositoryName: string): Promise<RepositoryCheck> {
        let result: RepositoryCheck = {
            hasWorked: false,
            message: `There is no package repository named "${repositoryName}" that logs in.`,
        };
        const reference: Reference | undefined = this.references()
            .find((item) => item.repositoryName === repositoryName);

        if (reference !== undefined) {
            const repository: PackageRepository = this.source.packageRepositories.getByName(repositoryName);

            try {
                await repository.check();
                result = {
                    hasWorked: true,
                    message: `${repository.name} accepted the credential "${reference.credentialName}".`,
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

    // -----------------------------------------------------------------------------------------------------------------
    // what is said when a credential that something needs is not as it needs it: not added, or added as the other kind
    private problemWith(owner: string, kind: CredentialKind, credentialName: string): string | null {
        let result: string | null = null;
        const foundKind: CredentialKind | null = this.credentialStore.kindOf(credentialName);

        if (foundKind === null) {
            result = `The ${owner} needs the ${CredentialService.noun(kind)} "${credentialName}", which has not been `
                + "added: an administrator adds it on the Credentials page.";
        }
        else if (foundKind !== kind) {
            result = `The ${owner} needs "${credentialName}" as ${CredentialService.article(kind)}, but it was added `
                + `as ${CredentialService.article(foundKind)}: an administrator adds it again as the right kind on the `
                + "Credentials page.";
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the owners in the configuration that use the credential with the given name and kind
    private usersOf(name: string, kind: CredentialKind): string[] {
        const matchingReferences: Reference[] = this.references().filter(
            (reference) => reference.credentialName === name && reference.kind === kind,
        );
        const result: string[] = matchingReferences.map((reference) => reference.owner);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // everything in the configuration that asks for a credential
    private references(): Reference[] {
        const result: Reference[] = [];

        for (const repository of this.source.packageRepositories.all()) {
            const credentialName: string | null = repository.credentialName();

            if (credentialName !== null) {
                result.push({
                    owner: `package repository ${repository.name}`,
                    kind: "login",
                    credentialName,
                    repositoryName: repository.name,
                });
            }
        }

        for (const actionRepository of this.source.actionRepositories?.all() ?? []) {
            if (
                CredentialService.doesUseCredentialStore(actionRepository)
                && actionRepository.credentialName !== null
            ) {
                const storedKind: CredentialKind | null = this.credentialStore.kindOf(actionRepository.credentialName);
                const preferredKind: CredentialKind = storedKind === "login" ? "login" : "value";

                result.push({
                    owner: `action repository ${actionRepository.name}`,
                    kind: preferredKind,
                    credentialName: actionRepository.credentialName,
                    repositoryName: null,
                });
            }
        }

        for (const environment of this.source.environments.all()) {
            for (const credential of environment.secretNames()) {
                result.push({
                    owner: `environment ${environment.name}`,
                    kind: "value",
                    credentialName: credential,
                    repositoryName: null,
                });
            }
        }

        for (const target of this.source.targets.all()) {
            for (const credential of target.secretNames()) {
                result.push({
                    owner: `target ${target.name}`,
                    kind: "value",
                    credentialName: credential,
                    repositoryName: null,
                });
            }
        }

        for (const processItem of this.source.processes?.all() ?? []) {
            for (const step of processItem.steps) {
                for (const credential of stepSecretsModule.secretNamesInStep(step)) {
                    result.push({
                        owner: `step ${step.name} (${processItem.name})`,
                        kind: "value",
                        credentialName: credential,
                        repositoryName: null,
                    });
                }
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the secret of a credential that is being added or changed
    private async write(
        name: string,
        kind: CredentialKind,
        input: CredentialInput,
        isRequiringSecret: boolean,
    ): Promise<void> {
        if (kind === "login") {
            const userName: string = this.cleaned(input.userName, "user name", 256);
            const password: string = this.cleaned(input.password, "password", 4096);
            const existingCredentials: BasicCredentials | null = this.credentialStore.basic(name);

            if (userName === "") {
                throw new CredentialError("invalid_request", "Enter the user name to log in with.");
            }

            if (password === "" && (isRequiringSecret || existingCredentials === null)) {
                throw new CredentialError("invalid_request", "Enter the password to log in with.");
            }

            let keptPassword: string = password;

            if (password === "") {
                keptPassword = existingCredentials?.password ?? "";
            }

            await this.credentialStore.save(
                name,
                {
                    userName,
                    password: keptPassword,
                },
            );
        }
        else {
            const value: string = this.cleaned(input.value, "value", 4096);
            const existingValue: string | null = this.credentialStore.value(name);

            if (value === "" && (isRequiringSecret || existingValue === null)) {
                throw new CredentialError("invalid_request", "Enter the secret value.");
            }

            let keptValue: string = value;

            if (value === "") {
                keptValue = existingValue ?? "";
            }

            await this.credentialStore.saveValue(name, keptValue);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text of a form made into one that can be used, or a refusal that says what is wrong
    private cleaned(value: string, what: string, longest: number): string {
        const result: string = value.trim();

        if (result.length > longest || /[\u0000-\u001f]/.test(result)) {
            throw new CredentialError(
                "invalid_request",
                `The ${what} is at most ${longest} characters, without control characters.`,
            );
        }

        return result;
    }
}
