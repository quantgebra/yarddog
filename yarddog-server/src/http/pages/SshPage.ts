import type * as express from "express";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { HostReport } from "@quantgebra/yarddog-runtime/ssh/SshHosts.ts";
import { SshError } from "@quantgebra/yarddog-runtime/ssh/SshError.ts";
import type { SshKey } from "@quantgebra/yarddog-runtime/ssh/SshKeyStore.ts";
import type { SshService, SshTargetRow } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import type { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";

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
// a target that logs in with a given ssh key, for linking from the key card
type KeyTargetView = {
    id: string;
    name: string;
    isLast: boolean;
};

// =====================================================================================================================
// a key as the page shows it: the public key is what goes on the machines, and the private key is never shown
type KeyView = {
    name: string;
    algorithm: string;
    publicKey: string;
    fingerprint: string;
    created: TimeView | null;
    targets: KeyTargetView[];
    hasTargets: boolean;
};

// =====================================================================================================================
// what the dedicated generate or import ssh key form page is shown with
type KeyFormModel = {
    name: string;
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// an ssh target as the page shows it, with what is trusted about its machine
type TargetView = {
    id: string;
    name: string;
    destination: string;
    port: number;
    credentialName: string;
    isDefaultUsed: boolean;
    isCredentialMissing: boolean;
    hostName: string | null;
    hostSpec: string | null;
    trusted: string[];
    isTrusted: boolean;
    problem: string | null;
};

// =====================================================================================================================
// what the page of ssh is shown with: the keys, the targets, and what the last thing that was done
// said (or what went wrong with it)
type SshModel = {
    isUnavailable: boolean;
    keys: KeyView[];
    targets: TargetView[];
    notice: string | null;
    error: string | null;
    csrfToken: string;
};

// =====================================================================================================================
// a key that a machine presents, as the page of a machine shows it
type PresentedKeyView = {
    type: string;
    fingerprint: string;
};

// =====================================================================================================================
// what the page for trusting a machine is shown with: where it is, which fingerprints are trusted for it, and what it
// presents now, for the administrator to compare with a source that they trust
type HostModel = {
    targetId: string;
    targetName: string;
    hostSpec: string;
    state: string;
    isUnknown: boolean;
    isTrusted: boolean;
    isChanged: boolean;
    known: string[];
    presented: PresentedKeyView[];
    error: string | null;
    csrfToken: string;
    returnTo: string | null;
};

// =====================================================================================================================
// the keys and the trusted machines of the server under /admin/ssh, which only administrators see: make keys for the
// targets to log in with, look at the fingerprint that a machine presents and trust it, and try a login. What is done
// is recorded with who did it.
export class SshPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // extracts the short algorithm token from an openssh public key line (for example "ssh-ed25519")
    private static algorithmOf(publicKey: string): string {
        let result: string = "ssh";
        const token: string = publicKey.trim().split(/\s+/)[0] ?? "";

        if (token !== "") {
            result = token;
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/admin/ssh";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.act(response, async () => null)));
        router.get(
            "/keys/new",
            this.createRequestHandler((request, response) => this.showKeyForm(
                response,
                "ssh-key-new",
                "New SSH key",
                "",
                null,
                200,
            )),
        );
        router.get(
            "/keys/import",
            this.createRequestHandler((request, response) => this.showKeyForm(
                response,
                "ssh-key-import",
                "Import SSH key",
                "",
                null,
                200,
            )),
        );
        router.post("/keys", this.createRequestHandler((request, response) => this.generateKey(request, response)));
        router.post(
            "/keys/import",
            this.createRequestHandler((request, response) => this.importKey(request, response)),
        );
        router.post(
            "/keys/:name/delete",
            this.createRequestHandler((request, response) => this.deleteKey(request, response)),
        );
        router.get(
            "/targets/:targetId/host",
            this.createRequestHandler((request, response) => this.showHost(
                response,
                String(request.params.targetId),
                null,
                this.returnPathOf(this.queryText(request, "next")),
            )),
        );
        router.post(
            "/targets/:targetId/trust",
            this.createRequestHandler((request, response) => this.trust(request, response)),
        );
        router.post(
            "/targets/:targetId/test",
            this.createRequestHandler((request, response) => this.testConnection(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // runs what an administrator asked for and shows the page again with what it said, or why it was refused
    private async act(
        response: express.Response,
        action: (sshService: SshService, actor: Actor) => Promise<string | null>,
        returnTo: string | null = null,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const sshService: SshService | null = this.deployServer.sshService;

        if (actor !== null) {
            if (sshService === null) {
                await this.show(response, actor, null, null, 200);
            }
            else {
                try {
                    const notice: string | null = await action(sshService, actor);

                    if (returnTo !== null) {
                        this.redirectBack(response, returnTo, notice, null);
                    }
                    else {
                        await this.show(response, actor, notice, null, 200);
                    }
                }
                catch (error) {
                    if (error instanceof SshError) {
                        if (returnTo !== null) {
                            this.redirectBack(response, returnTo, null, error.message);
                        }
                        else {
                            await this.show(response, actor, null, error.message, this.statusOf(error));
                        }
                    }
                    else {
                        throw error;
                    }
                }
            }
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
    // shows the page of keys and targets, with what the last action said or what was wrong with it
    private async show(
        response: express.Response,
        actor: Actor,
        notice: string | null,
        error: string | null,
        status: number,
    ): Promise<void> {
        const sshService: SshService | null = this.deployServer.sshService;
        let model: SshModel = {
            isUnavailable: true,
            keys: [],
            targets: [],
            notice,
            error,
            csrfToken: this.csrfToken(response),
        };

        if (sshService !== null) {
            const keys: SshKey[] = await sshService.listKeys();
            const targets: SshTargetRow[] = await sshService.targetRows();
            const targetsByKey: Map<string, SshTargetRow[]> = new Map();

            for (const target of targets) {
                const list: SshTargetRow[] = targetsByKey.get(target.credentialName) ?? [];

                list.push(target);
                targetsByKey.set(target.credentialName, list);
            }

            model = {
                ...model,
                isUnavailable: false,
                keys: keys.map((key) => {
                    const users: SshTargetRow[] = targetsByKey.get(key.name) ?? [];
                    const keyTargets: KeyTargetView[] = users.map((target, index) => ({
                        id: target.id,
                        name: target.name,
                        isLast: index === users.length - 1,
                    }));

                    return {
                        name: key.name,
                        algorithm: SshPage.algorithmOf(key.publicKey),
                        publicKey: key.publicKey,
                        fingerprint: key.fingerprint,
                        created: pageFormatModule.formatTime(key.createdAt),
                        targets: keyTargets,
                        hasTargets: keyTargets.length > 0,
                    };
                }),
                targets: targets.map((target) => ({
                    id: target.id,
                    name: target.name,
                    destination: target.destination,
                    port: target.port,
                    credentialName: target.credentialName,
                    isDefaultUsed: target.isDefaultUsed,
                    isCredentialMissing: target.isCredentialMissing,
                    hostName: target.host?.endpoint.hostName ?? null,
                    hostSpec: target.host?.endpoint.hostSpec ?? null,
                    trusted: target.host?.trustedFingerprints ?? [],
                    isTrusted: target.host?.state === "trusted",
                    problem: target.problem,
                })),
            };
        }

        this.send(
            response,
            "ssh",
            {
                title: "SSH",
                section: "admin-ssh",
                isLive: false,
            },
            model,
            status,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // redirects back to the page that sent an ssh action, carrying a notice or error message in the query
    private redirectBack(
        response: express.Response,
        returnTo: string,
        notice: string | null,
        error: string | null,
    ): void {
        const params: URLSearchParams = new URLSearchParams();

        if (notice !== null) {
            params.set("sshNotice", notice);
        }

        if (error !== null) {
            params.set("sshError", error);
        }

        const query: string = params.toString();
        const location: string = query === "" ? returnTo : `${returnTo}?${query}`;

        response.redirect(303, location);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the status for a refusal, whatever kind it is
    private statusOf(error: SshError): number {
        return HTTP_STATUS_BY_REASON[error.reason] ?? 400;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows a dedicated key creation or import page, or falls back to the main ssh page when ssh storage is unavailable
    private async showKeyForm(
        response: express.Response,
        view: "ssh-key-new" | "ssh-key-import",
        title: string,
        name: string,
        error: string | null,
        status: number,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const sshService: SshService | null = this.deployServer.sshService;

        if (actor !== null) {
            if (sshService !== null) {
                const model: KeyFormModel = {
                    name,
                    error,
                    csrfToken: this.csrfToken(response),
                };

                this.send(
                    response,
                    view,
                    {
                        title,
                        section: "admin-ssh",
                        isLive: false,
                    },
                    model,
                    status,
                );
            }
            else {
                await this.show(response, actor, null, null, 200);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the key that the form names, and says what to do with its public key
    private async generateKey(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const sshService: SshService | null = this.deployServer.sshService;
        const name: string = String(request.body?.name ?? "");
        const returnTo: string | null = this.returnPathOf(request.body?.returnTo);

        if (actor !== null) {
            if (sshService !== null) {
                try {
                    const key: SshKey = await sshService.generateKey(actor, name);
                    const notice: string = `The key "${key.name}" was made. Put its public key on the machines that `
                        + "its targets log in to.";

                    if (returnTo !== null) {
                        this.redirectBack(response, returnTo, notice, null);
                    }
                    else {
                        await this.show(response, actor, notice, null, 200);
                    }
                }
                catch (error) {
                    if (error instanceof SshError) {
                        if (returnTo !== null) {
                            this.redirectBack(response, returnTo, null, error.message);
                        }
                        else {
                            await this.showKeyForm(
                                response,
                                "ssh-key-new",
                                "New SSH key",
                                name,
                                error.message,
                                this.statusOf(error),
                            );
                        }
                    }
                    else {
                        throw error;
                    }
                }
            }
            else {
                await this.show(response, actor, null, null, 200);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a safe page path that a form or link asked to return to after acting, null when none was given
    private returnPathOf(value: unknown): string | null {
        let result: string | null = null;

        if (typeof value === "string" && value !== "") {
            const safePath: string = this.safeNext(value);

            if (safePath !== "/") {
                result = safePath;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // keeps the private key that the form carries, and its public key when it carries one. Neither is ever shown
    // again: a refusal shows the form again without them.
    private async importKey(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const sshService: SshService | null = this.deployServer.sshService;
        const name: string = String(request.body?.name ?? "");
        const returnTo: string | null = this.returnPathOf(request.body?.returnTo);

        if (actor !== null) {
            if (sshService !== null) {
                try {
                    const key: SshKey = await sshService.importKey(
                        actor,
                        name,
                        String(request.body?.privateKey ?? ""),
                        String(request.body?.publicKey ?? ""),
                    );
                    const notice: string = `The key "${key.name}" was imported. Put its public key on the machines `
                        + "that its targets log in to, if it is not there already.";

                    if (returnTo !== null) {
                        this.redirectBack(response, returnTo, notice, null);
                    }
                    else {
                        await this.show(response, actor, notice, null, 200);
                    }
                }
                catch (error) {
                    if (error instanceof SshError) {
                        if (returnTo !== null) {
                            this.redirectBack(response, returnTo, null, error.message);
                        }
                        else {
                            await this.showKeyForm(
                                response,
                                "ssh-key-import",
                                "Import SSH key",
                                name,
                                error.message,
                                this.statusOf(error),
                            );
                        }
                    }
                    else {
                        throw error;
                    }
                }
            }
            else {
                await this.show(response, actor, null, null, 200);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // deletes the key with the name in the address
    private async deleteKey(request: express.Request, response: express.Response): Promise<void> {
        await this.act(response, async (sshService, actor) => {
            const name: string = String(request.params.name);

            await sshService.deleteKey(name);

            return `The key "${name}" was deleted.`;
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // shows what a machine presents, with the fingerprints trusted for it, or why it could not be asked
    private async showHost(
        response: express.Response,
        targetId: string,
        error: string | null,
        returnTo: string | null = null,
    ): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const sshService: SshService | null = this.deployServer.sshService;

        if (actor !== null && sshService !== null) {
            try {
                const scannedHost: { target: SshTarget; report: HostReport } = await sshService.scanHost(targetId);
                const model: HostModel = {
                    targetId: scannedHost.target.id,
                    targetName: scannedHost.target.name,
                    hostSpec: scannedHost.report.endpoint.hostSpec,
                    state: scannedHost.report.state,
                    isUnknown: scannedHost.report.state === "unknown",
                    isTrusted: scannedHost.report.state === "trusted",
                    isChanged: scannedHost.report.state === "changed",
                    known: scannedHost.report.trustedFingerprints,
                    presented: scannedHost.report.presentedKeys.map((key) => ({
                        type: key.type,
                        fingerprint: key.fingerprint,
                    })),
                    error,
                    csrfToken: this.csrfToken(response),
                    returnTo,
                };

                this.send(
                    response,
                    "ssh-host",
                    {
                        title: `Host key of ${scannedHost.target.name}`,
                        section: returnTo !== null && returnTo.startsWith("/targets/") ? "targets" : "admin-ssh",
                        isLive: false,
                    },
                    model,
                    error === null ? 200 : 409,
                );
            }
            catch (failure) {
                if (failure instanceof SshError) {
                    if (returnTo !== null) {
                        this.redirectBack(response, returnTo, null, failure.message);
                    }
                    else {
                        await this.show(response, actor, null, failure.message, this.statusOf(failure));
                    }
                }
                else {
                    throw failure;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // trusts the machine by the fingerprints that the form carries, and leads back to the page of keys and targets;
    // when that is refused it shows the machine again with the reason
    private async trust(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = this.requestingActor(response);
        const sshService: SshService | null = this.deployServer.sshService;
        const targetId: string = String(request.params.targetId);
        const returnTo: string | null = this.returnPathOf(request.body?.returnTo);

        if (actor !== null && sshService !== null) {
            try {
                const report: HostReport = await sshService.trustHost(
                    targetId,
                    this.fingerprintsIn(request.body?.fingerprint),
                    request.body?.shouldReplace === "on",
                );
                const notice: string = `${report.endpoint.hostSpec} is trusted now.`;

                if (returnTo !== null) {
                    this.redirectBack(response, returnTo, notice, null);
                }
                else {
                    await this.show(response, actor, notice, null, 200);
                }
            }
            catch (error) {
                if (error instanceof SshError && error.reason === "conflict") {
                    await this.showHost(response, targetId, error.message, returnTo);
                }
                else if (error instanceof SshError) {
                    if (returnTo !== null) {
                        this.redirectBack(response, returnTo, null, error.message);
                    }
                    else {
                        await this.show(response, actor, null, error.message, this.statusOf(error));
                    }
                }
                else {
                    throw error;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fingerprints that a form carries, one or several
    private fingerprintsIn(value: unknown): string[] {
        const values: unknown[] = Array.isArray(value) ? value : [value];

        return values.filter((item): item is string => typeof item === "string" && item !== "");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tries a login to the machine of the target in the address, and says how it went
    private async testConnection(request: express.Request, response: express.Response): Promise<void> {
        const returnTo: string | null = this.returnPathOf(request.body?.returnTo);

        await this.act(
            response,
            async (sshService, actor) => {
                const result: { hasWorked: boolean; output: string } = await sshService.testConnection(
                    String(request.params.targetId),
                );

                // a login that did not work is shown as an error, not as the notice that success is shown with
                if (!result.hasWorked) {
                    throw new SshError("refused", `The login failed: ${result.output}`);
                }

                return "The login worked.";
            },
            returnTo,
        );
    }
}
