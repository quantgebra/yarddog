import * as express from "express";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import type {
    SkillDiscoveryIndexJsonType,
    SkillsArchive,
} from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";

// =====================================================================================================================
// serves the Agent Skills Discovery v0.2.0 index (index.json), per-skill .tar.gz bundles, and individual skill files
// under /.well-known/agent-skills and /.well-known/skills so `npx skills add <yarddog-url>` discovers, verifies, and
// installs the version-matched skills shipped with this server
export class WellKnownSkillsEndpoint {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // primary discovery prefix checked first by `npx skills`
    public static readonly AGENT_SKILLS_PATH: string = "/.well-known/agent-skills";
    // legacy fallback prefix also probed by `npx skills` and older well-known clients
    public static readonly LEGACY_SKILLS_PATH: string = "/.well-known/skills";

    // -----------------------------------------------------------------------------------------------------------------
    // whether a request path targets either well-known skills discovery prefix
    public static isWellKnownPath(requestPath: string): boolean {
        const isPrimary: boolean = requestPath === WellKnownSkillsEndpoint.AGENT_SKILLS_PATH
            || requestPath.startsWith(`${WellKnownSkillsEndpoint.AGENT_SKILLS_PATH}/`);
        const isLegacy: boolean = requestPath === WellKnownSkillsEndpoint.LEGACY_SKILLS_PATH
            || requestPath.startsWith(`${WellKnownSkillsEndpoint.LEGACY_SKILLS_PATH}/`);
        const result: boolean = isPrimary || isLegacy;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // selects a safe content-type header for an individual file inside a skill folder
    private static contentTypeFor(relativePath: string): string {
        let result: string = "text/plain; charset=utf-8";

        if (relativePath.endsWith(".md")) {
            result = "text/markdown; charset=utf-8";
        }
        else if (relativePath.endsWith(".json")) {
            result = "application/json; charset=utf-8";
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the pre-built catalog of skills shipped with this server
    private readonly skillsArchive: SkillsArchive;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(skillsArchive: SkillsArchive) {
        this.skillsArchive = skillsArchive;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // creates an Express router mounted at one of the well-known prefixes
    public createRouter(mountPrefix: string): express.Router {
        const result: express.Router = express.Router();

        result.get("/index.json", (_request: express.Request, response: express.Response) => {
            this.sendIndex(mountPrefix, response);
        });
        result.get("/:entryName", (request: express.Request, response: express.Response) => {
            this.sendArchiveEntry(request, response);
        });
        result.get("/:skillName/*filePath", (request: express.Request, response: express.Response) => {
            this.sendSkillFile(request, response);
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /index.json: serves the v0.2.0 Agent Skills Discovery index
    private sendIndex(mountPrefix: string, response: express.Response): void {
        const indexBody: SkillDiscoveryIndexJsonType = this.skillsArchive.discoveryIndex(mountPrefix);

        response
            .status(200)
            .setHeader("Cache-Control", "public, max-age=60")
            .json(indexBody);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /:skillName.tar.gz: serves a single skill's deterministic .tar.gz bundle
    private sendArchiveEntry(request: express.Request, response: express.Response): void {
        const entryName: string = String(request.params.entryName ?? "");
        const archiveSuffix: string = ".tar.gz";
        let archiveBytes: Buffer | null = null;
        let skillName: string = "";

        if (entryName.endsWith(archiveSuffix) && entryName.length > archiveSuffix.length) {
            skillName = entryName.slice(0, -archiveSuffix.length);
            archiveBytes = this.skillsArchive.skillArchiveBytes(skillName);
        }

        if (archiveBytes !== null) {
            response
                .status(200)
                .type("application/gzip")
                .setHeader("Cache-Control", "public, max-age=60")
                .setHeader("Content-Length", String(archiveBytes.byteLength))
                .setHeader("Content-Disposition", `attachment; filename="${skillName}.tar.gz"`)
                .send(archiveBytes);
        }
        else {
            ApiResource.notFound(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /:skillName/*filePath: serves an individual file from a skill directory (such as SKILL.md or references/*.md)
    private sendSkillFile(request: express.Request, response: express.Response): void {
        const skillName: string = String(request.params.skillName ?? "");
        const rawFileParam: unknown = request.params.filePath;
        let relativePath: string = "";

        if (Array.isArray(rawFileParam)) {
            relativePath = rawFileParam.map((segment) => String(segment)).join("/");
        }
        else if (typeof rawFileParam === "string") {
            relativePath = rawFileParam;
        }

        const fileBytes: Buffer | null = this.skillsArchive.skillFileBytes(skillName, relativePath);

        if (fileBytes !== null) {
            response
                .status(200)
                .setHeader("Content-Type", WellKnownSkillsEndpoint.contentTypeFor(relativePath))
                .setHeader("Cache-Control", "public, max-age=60")
                .setHeader("Content-Length", String(fileBytes.byteLength))
                .send(fileBytes);
        }
        else {
            ApiResource.notFound(response);
        }
    }
}
