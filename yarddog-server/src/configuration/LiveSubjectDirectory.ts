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
            const loadedProjects: { id: string; name: string }[] = [...this.liveConfiguration.projects.all()];
            const seenProjectIds: Set<string> = new Set(loadedProjects.map((item) => item.id));

            for (const brokenProject of this.liveConfiguration.broken.projects) {
                if (brokenProject.id !== null && !seenProjectIds.has(brokenProject.id)) {
                    seenProjectIds.add(brokenProject.id);
                    loadedProjects.push({
                        id: brokenProject.id,
                        name: brokenProject.name,
                    });
                }
            }

            subjects = loadedProjects;
        }
        else if (kind === "environment") {
            const loadedEnvironments: { id: string; name: string }[] = [...this.liveConfiguration.environments.all()];
            const seenEnvironmentIds: Set<string> = new Set(loadedEnvironments.map((item) => item.id));

            for (const brokenEnvironment of this.liveConfiguration.broken.environments) {
                if (brokenEnvironment.id !== null && !seenEnvironmentIds.has(brokenEnvironment.id)) {
                    seenEnvironmentIds.add(brokenEnvironment.id);
                    loadedEnvironments.push({
                        id: brokenEnvironment.id,
                        name: brokenEnvironment.name,
                    });
                }
            }

            subjects = loadedEnvironments;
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
