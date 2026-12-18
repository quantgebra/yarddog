import type { SubjectKind } from "@quantgebra/yarddog-runtime/authorization/Permission.ts";
import type { SubjectChoice, SubjectDirectory } from "@quantgebra/yarddog-server/permissions/SubjectDirectory.ts";
import type { LiveConfiguration } from "@quantgebra/yarddog-server/LiveConfiguration.ts";

// =====================================================================================================================
// the projects and environments of the configuration in use, as the subjects that grants are limited to
export class LiveSubjectDirectory implements SubjectDirectory {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the configuration in use, which is replaced when a new one is read
    private readonly liveConfiguration: LiveConfiguration;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(liveConfiguration: LiveConfiguration) {
        this.liveConfiguration = liveConfiguration;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public subjectsOf(kind: SubjectKind): SubjectChoice[] {
        let subjects: { id: string; name: string }[] = [];

        if (kind === "project") {
            subjects = this.liveConfiguration.projects.all();
        }
        else if (kind === "environment") {
            subjects = this.liveConfiguration.environments.all();
        }
        else {
            subjects = this.liveConfiguration.repositories.all().map((repository) => ({
                id: repository.id,
                name: repository.name,
            }));
        }

        return subjects
            .map((subject) => ({
                id: subject.id,
                label: subject.name,
            }))
            .sort((left, right) => left.label.localeCompare(right.label));
    }
}
