import * as express from "express";
import type { EntityReadme } from "@quantgebra/workdog-config/loading/entity-readme.js";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { DeployError, DeployErrorReason } from "@quantgebra/yarddog-runtime/utils/DeployError.ts";
import type { DeployServer } from "../server/DeployServer.js";

// =====================================================================================================================
// an attached Markdown runbook/documentation file as the api shows it on a configured entity
export type EntityReadmeResponse = {
    markdown: string;
    origin: ConfigSource | null;
};

// =====================================================================================================================
// one resource of the api, such as the targets or the projects: the routes under one path, answered by calling the
// deploy server. Every resource is mounted the same way and answers the same way when something is not found, so the
// http server holds a list of them and the resources only differ in what they say.
export abstract class ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the answer to a request for something that is not there: 404 with a json body
    public static notFound(response: express.Response): void {
        response.status(404).json({ error: "not_found" });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the answer to a request that is wrong, such as a query parameter that is not valid: 400 with a json body that
    // says what is wrong
    public static badRequest(response: express.Response, message: string): void {
        response.status(400).json({
            error: "bad_request",
            message,
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the answer to a request that was refused for a reason that the person can be told: the status that fits the
    // reason, with a json body that says which and why, and, for a clash with a release that exists, which one
    public static refused(response: express.Response, error: DeployError): void {
        const statuses: Record<DeployErrorReason, number> = {
            invalid_request: 400,
            not_found: 404,
            forbidden: 403,
            conflict: 409,
            refused: 422,
        };

        response.status(statuses[error.reason]).json({
            error: error.reason,
            message: error.message,
            ...(error.relatedId === null ? {} : { releaseId: error.relatedId }),
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text of a query parameter, undefined when it is left out or is not a single piece of text
    public static textOf(request: express.Request, name: string): string | undefined {
        let result: string | undefined = undefined;
        const value: unknown = request.query[name];

        if (typeof value === "string") {
            result = value;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the number of items a request for a list asks for: the limit query parameter, which is a whole number from 1 to
    // 200 and 50 when it is left out; null when it is something else
    public static limitOf(request: express.Request): number | null {
        let result: number | null = 50;
        const text: unknown = request.query.limit;

        if (text !== undefined) {
            const asNumber: number = Number(ApiResource.textOf(request, "limit"));
            const isWhole: boolean = Number.isInteger(asNumber);

            if (isWhole && asNumber >= 1 && asNumber <= 200) {
                result = asNumber;
            }
            else {
                result = null;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the status query parameter of a request for a list: undefined when it is left out, null when it is not a status
    public static statusOf(request: express.Request): RunStatus | undefined | null {
        let result: RunStatus | undefined | null = undefined;
        const text: unknown = request.query.status;

        if (text !== undefined) {
            const isActive: boolean = text === "queued" || text === "running";
            const isFinished: boolean = text === "success" || text === "failure";
            const isKnown: boolean = isActive || isFinished;

            if (isKnown) {
                result = text as RunStatus;
            }
            else {
                result = null;
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted, such as /api/targets
    public abstract readonly path: string;
    // the deploy server the requests are answered with
    protected readonly deployServer: DeployServer;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer) {
        this.deployServer = deployServer;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the routes of the resource to a router, whose paths are relative to the path of the resource
    protected abstract routes(router: express.Router): void;

    // -----------------------------------------------------------------------------------------------------------------
    // the router with the routes of the resource, to be mounted at its path
    public createRouter(): express.Router {
        const result: express.Router = express.Router();

        this.routes(result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // formats an entity's attached README for JSON API and MCP responses; null when the entity has no README
    protected readmeResponseOf(readme: EntityReadme | null): EntityReadmeResponse | null {
        let result: EntityReadmeResponse | null = null;

        if (readme !== null) {
            result = {
                markdown: readme.markdown,
                origin: this.deployServer.originOf(readme.path),
            };
        }

        return result;
    }
}
