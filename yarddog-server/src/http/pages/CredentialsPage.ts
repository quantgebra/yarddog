import type * as express from "express";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { CredentialError } from "@quantgebra/yarddog-server/credentials/CredentialError.ts";
import type {
    CredentialInput,
    CredentialNeed,
    CredentialService,
    CredentialsView,
    RepositoryCheck,
} from "@quantgebra/yarddog-server/credentials/CredentialService.ts";
import type { CredentialKind } from "@quantgebra/workdog-runtime/credentials/credential-store.js";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";

// =====================================================================================================================
// the status that a refusal is answered with
const HTTP_STATUS_BY_REASON: Record<string, number> = {
    invalid_request: 400,
    forbidden: 403,
    not_found: 404,
    conflict: 409,
    refused: 422,
};

// =====================================================================================================================
// a credential as the page shows it: a login says who it logs in as, a value says nothing about itself
type CredentialRowView = {
    name: string;
    isLogin: boolean;
    userName: string;
    updated: TimeView | null;
    usedBy: string;
    isUsed: boolean;
};

// =====================================================================================================================
// something that needs a credential as the page shows it, with what is wrong when it is not as it needs it, and the way
// to add it
type NeedRowView = {
    owner: string;
    credentialName: string;
    isLogin: boolean;
    isPresent: boolean;
    isWrongKind: boolean;
    isMissing: boolean;
    repositoryName: string | null;
    canTry: boolean;
    addPath: string;
    replacePath: string;
};

// =====================================================================================================================
// what the page of the credentials is shown with: the credentials, the package repositories that log in, and what the
// last action said or what was wrong with it
type CredentialsModel = {
    credentials: CredentialRowView[];
    needs: NeedRowView[];
    hasCredentials: boolean;
    hasNeeds: boolean;
    notice: string | null;
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// what the form of a credential is shown with: what was entered, never the password
type CredentialFormModel = {
    heading: string;
    action: string;
    isNew: boolean;
    canKeepExistingPassword: boolean;
    canKeepExistingValue: boolean;
    name: string;
    kind: CredentialKind;
    isLogin: boolean;
    isValue: boolean;
    userName: string;
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// the credentials that package repositories log in with, under /admin/credentials, which only administrators see: add
// one with a user name and a password, change or delete it, and try a package repository with the credential that it
// names. A package repository names its credential in its configuration; the password is kept by the server in a file
// of its own and is never shown again. What is done is recorded with who did it.
export class CredentialsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/admin/credentials";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((_request, response) => this.act(response, async () => null)));
        router.get("/new", this.createRequestHandler(async (request, response) => this.newForm(request, response)));
        router.post("/", this.createRequestHandler((request, response) => this.save(request, response, true)));
        router.post(
            "/repositories/:name/check",
            this.createRequestHandler((request, response) => this.act(response, async (credentialService) => {
                const name: string = String(request.params.name);
                const check: RepositoryCheck = await credentialService.checkRepository(name);

                if (!check.hasWorked) {
                    throw new CredentialError("refused", `The package repository could not be used: ${check.message}`);
                }

                return check.message;
            })),
        );
        router.get("/:name/edit", this.createRequestHandler((request, response) => this.editForm(request, response)));
        router.post("/:name", this.createRequestHandler((request, response) => this.save(request, response, false)));
        router.post(
            "/:name/delete",
            this.createRequestHandler((request, response) => this.act(response, async (credentialService) => {
                const name: string = String(request.params.name);

                await credentialService.remove(name);

                return `The credential "${name}" was deleted.`;
            })),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs what an administrator asked for and shows the credentials again with what it said, or why it was refused
    private async act(
        response: express.Response,
        action: (credentialService: CredentialService, actor: Actor) => Promise<string | null>,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const credentialService: CredentialService | null = this.deployServer.credentialService;

        if (actor !== null && credentialService !== null) {
            try {
                const notice: string | null = await action(credentialService, actor);

                await this.show(response, notice, null, 200);
            }
            catch (error) {
                if (error instanceof CredentialError) {
                    await this.show(response, null, error.message, this.statusOf(error));
                }
                else {
                    throw error;
                }
            }
        }
        else if (actor !== null) {
            this.notFound(response, "page");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the person who is asking, null (after answering that it is not allowed) when nobody is; only administrators get
    // this far, since the server lets only them through to these pages
    private requestingActor(response: express.Response): Actor | null {
        const result: Actor | null = actorsModule.actorOf(this.deployServer, response);

        if (result === null) {
            this.forbidden(response);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the credentials, with what the last action said or what was wrong with it
    private async show(
        response: express.Response,
        notice: string | null,
        error: string | null,
        status: number,
    ): Promise<void> {
        const credentialService: CredentialService | null = this.deployServer.credentialService;

        if (credentialService === null) {
            this.notFound(response, "page");
        }
        else {
            const view: CredentialsView = await credentialService.view();
            const model: CredentialsModel = {
                credentials: view.credentials.map((credential) => ({
                    name: credential.name,
                    isLogin: credential.kind === "login",
                    userName: credential.userName ?? "",
                    updated: pageFormatModule.formatTime(credential.updatedAt),
                    usedBy: credential.usedBy.join(", "),
                    isUsed: credential.usedBy.length > 0,
                })),
                needs: view.needs.map((need) => this.needRowOf(need)),
                hasCredentials: view.credentials.length > 0,
                hasNeeds: view.needs.length > 0,
                notice,
                error,
                csrfToken: this.csrfToken(response),
            };

            this.send(
                response,
                "credentials",
                {
                    title: "Credentials",
                    section: "admin-credentials",
                    isLive: false,
                },
                model,
                status,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // something that needs a credential as the page shows it
    private needRowOf(need: CredentialNeed): NeedRowView {
        const encodedName: string = encodeURIComponent(need.credentialName);

        return {
            owner: need.owner,
            credentialName: need.credentialName,
            isLogin: need.kind === "login",
            isPresent: need.isPresent,
            isWrongKind: need.isWrongKind,
            isMissing: !need.isPresent && !need.isWrongKind,
            repositoryName: need.repositoryName,
            canTry: need.isPresent && need.repositoryName !== null,
            addPath: `/admin/credentials/new?name=${encodedName}&kind=${need.kind}`,
            replacePath: `/admin/credentials/${encodedName}/edit?kind=${need.kind}`,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the status for a refusal, whatever kind it is
    private statusOf(error: CredentialError): number {
        return HTTP_STATUS_BY_REASON[error.reason] ?? 400;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the form to add a credential, with the name filled in when a package repository asked for one
    private newForm(request: express.Request, response: express.Response): void {
        const actor: Actor | null = this.requestingActor(response);

        if (actor !== null && this.deployServer.credentialService !== null) {
            const kind: CredentialKind = this.queryText(request, "kind") === "value" ? "value" : "login";
            const input: CredentialInput = this.inputOf(this.queryText(request, "name") ?? "", kind, null);

            this.form(response, input, true, null, null, 200);
        }
        else if (actor !== null) {
            this.notFound(response, "page");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows the form of a credential, with what was entered when it is shown again after a refusal
    private form(
        response: express.Response,
        input: CredentialInput,
        isNew: boolean,
        existingKind: CredentialKind | null,
        error: string | null,
        status: number,
    ): void {
        const name: string = input.name;
        const model: CredentialFormModel = {
            heading: isNew ? "Add a credential" : `Credential ${name}`,
            action: isNew ? "/admin/credentials" : `/admin/credentials/${name}`,
            isNew,
            canKeepExistingPassword: !isNew && existingKind === "login",
            canKeepExistingValue: !isNew && existingKind === "value",
            name,
            kind: input.kind,
            isLogin: input.kind === "login",
            isValue: input.kind === "value",
            userName: input.userName,
            error,
            csrfToken: this.csrfToken(response),
        };

        this.send(
            response,
            "credential",
            {
                title: model.heading,
                section: "admin-credentials",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what a form starts with: the name and kind, and the user name of a login that is being changed, never a secret
    private inputOf(name: string, kind: CredentialKind, userName: string | null): CredentialInput {
        return {
            name,
            kind,
            userName: userName ?? "",
            password: "",
            value: "",
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds or changes a credential; a refusal shows the form again with what was entered, but not the password
    private async save(request: express.Request, response: express.Response, isAdding: boolean): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const credentialService: CredentialService | null = this.deployServer.credentialService;

        if (actor !== null && credentialService !== null) {
            let name: string = String(request.params.name);

            if (isAdding) {
                name = this.text(request, "name");
            }

            const rawKind: string = this.text(request, "kind").trim();
            let existingKind: CredentialKind | null = null;

            if (!isAdding) {
                const currentView: CredentialsView = await credentialService.view();
                existingKind = currentView.credentials.find((item) => item.name === name)?.kind ?? null;
            }

            let resolvedKind: CredentialKind = "login";

            if (rawKind === "value") {
                resolvedKind = "value";
            }
            else if (rawKind === "login") {
                resolvedKind = "login";
            }
            else if (existingKind !== null) {
                resolvedKind = existingKind;
            }

            const input: CredentialInput = {
                name,
                kind: resolvedKind,
                userName: this.text(request, "userName"),
                password: this.text(request, "password"),
                value: this.text(request, "value"),
            };

            try {
                await credentialService.save(input, isAdding);
                await this.show(response, `The credential "${input.name.trim()}" was saved.`, null, 200);
            }
            catch (error) {
                if (error instanceof CredentialError) {
                    const keptInput: CredentialInput = {
                        ...input,
                        password: "",
                        value: "",
                    };

                    this.form(response, keptInput, isAdding, existingKind, error.message, this.statusOf(error));
                }
                else {
                    throw error;
                }
            }
        }
        else if (actor !== null) {
            this.notFound(response, "page");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text that a field of the form carries, empty when it is left out
    private text(request: express.Request, name: string): string {
        const value: unknown = request.body?.[name];

        return typeof value === "string" ? value : "";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the form to change the credential in the address, which has its user name
    private async editForm(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const credentialService: CredentialService | null = this.deployServer.credentialService;

        if (actor !== null && credentialService !== null) {
            const name: string = String(request.params.name);
            const view: CredentialsView = await credentialService.view();
            const foundCredential: CredentialsView["credentials"][number] | undefined =
                view.credentials.find((credential) => credential.name === name);

            if (foundCredential === undefined) {
                this.notFound(response, "credential");
            }
            else {
                const requestedKindText: string | undefined = this.queryText(request, "kind");
                let selectedKind: CredentialKind = foundCredential.kind;

                if (requestedKindText === "login" || requestedKindText === "value") {
                    selectedKind = requestedKindText;
                }

                const input: CredentialInput = this.inputOf(name, selectedKind, foundCredential.userName);

                this.form(response, input, false, foundCredential.kind, null, 200);
            }
        }
        else if (actor !== null) {
            this.notFound(response, "page");
        }
    }
}
