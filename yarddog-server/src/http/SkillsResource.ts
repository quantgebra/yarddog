import type * as express from "express";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import type { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import type { SkillsArchive, SkillSummary } from "@quantgebra/yarddog-server/http/skills/SkillsArchive.ts";

// =====================================================================================================================
// the response to GET /api/skills: the agent skills that this server ships with
type SkillListResponse = {
    skills: SkillSummary[];
};

// =====================================================================================================================
// the agent skills under /api/skills and /api/skills.tar.gz: GET /skills lists the skills shipped with this version of
// the server, and GET /skills.tar.gz downloads them as a gzipped tar archive ready to unpack into ~/.agents/skills
export class SkillsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // filename suggested when downloading the skills archive
    public static readonly ARCHIVE_FILE_NAME: string = "yarddog-skills.tar.gz";

    // -----------------------------------------------------------------------------------------------------------------
    // sends the gzipped tar archive of the server's skills on an HTTP response
    public static sendArchive(response: express.Response, skillsArchive: SkillsArchive): void {
        response
            .status(200)
            .type("application/gzip")
            .setHeader("Content-Disposition", `attachment; filename="${SkillsResource.ARCHIVE_FILE_NAME}"`)
            .send(skillsArchive.archiveBytes());
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // mounted at /api so both /api/skills and /api/skills.tar.gz belong to one resource
    public readonly path: string = "/api";
    // the pre-loaded skills archive served to callers
    private readonly skillsArchive: SkillsArchive;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, skillsArchive: SkillsArchive) {
        super(deployServer);
        this.skillsArchive = skillsArchive;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/skills", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get(
            "/skills.tar.gz",
            (request: express.Request, response: express.Response) => this.downloadArchive(request, response),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /api/skills: lists the shipped skills with their descriptions and files
    private list(_request: express.Request, response: express.Response): void {
        const body: SkillListResponse = {
            skills: this.skillsArchive.summaries(),
        };

        response.json(body);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /api/skills.tar.gz: downloads the shipped skills as a .tar.gz archive
    private downloadArchive(_request: express.Request, response: express.Response): void {
        SkillsResource.sendArchive(response, this.skillsArchive);
    }
}
