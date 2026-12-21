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
// the agent skills catalog under /api/skills: GET / lists the skills shipped with this version of the server (install
// and downloads are served publicly through /.well-known/agent-skills/index.json for `npx skills`)
export class SkillsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/skills";
    // the pre-loaded skills catalog served to callers
    private readonly skillsArchive: SkillsArchive;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(deployServer: DeployServer, skillsArchive: SkillsArchive) {
        super(deployServer);
        this.skillsArchive = skillsArchive;
    }

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /api/skills: lists the shipped skills with their descriptions and files
    private list(_request: express.Request, response: express.Response): void {
        const body: SkillListResponse = {
            skills: this.skillsArchive.summaries(),
        };

        response.json(body);
    }
}
