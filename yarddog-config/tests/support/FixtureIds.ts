// the ids of the entities in the fixture configuration under yarddog-config/tests/fixtures, written out in the fixture
// files too. They are valid uuids that are easy to tell apart: e... environments, a... targets, b... projects.

export const DEV_ENVIRONMENT_ID: string = "e0000000-0000-4000-8000-000000000001";
export const CANARY_ENVIRONMENT_ID: string = "e0000000-0000-4000-8000-000000000002";
export const PROD_ENVIRONMENT_ID: string = "e0000000-0000-4000-8000-000000000003";
export const STANDARD_PIPELINE_ID: string = "f0000000-0000-4000-8000-000000000001";
export const WITH_CANARY_PIPELINE_ID: string = "f0000000-0000-4000-8000-000000000002";
// a well-formed id that no fixture environment has
export const UNKNOWN_ENVIRONMENT_ID: string = "e0000000-0000-4000-8000-0000000000ff";

export const WEB_TARGET_ID: string = "a0000000-0000-4000-8000-000000000001";
export const WINDOWS_TARGET_ID: string = "a0000000-0000-4000-8000-000000000002";
export const DB_TARGET_ID: string = "a0000000-0000-4000-8000-000000000003";
// a well-formed id that no fixture target has
export const UNKNOWN_TARGET_ID: string = "a0000000-0000-4000-8000-0000000000ff";

export const FIXTURE_PROJECT_ID: string = "b0000000-0000-4000-8000-000000000001";
export const OTHER_PROJECT_ID: string = "b0000000-0000-4000-8000-000000000002";
// a well-formed id that no fixture project has
export const UNKNOWN_PROJECT_ID: string = "b0000000-0000-4000-8000-0000000000ff";

// the process in yarddog-config/tests/fixtures/config/processes, which belongs to no project, and the deploy process of
// the fixture project
export const FIXTURE_PROCESS_ID: string = "c0000000-0000-4000-8000-0000000000a1";
export const FIXTURE_PROJECT_DEPLOY_PROCESS_ID: string = "c0000000-0000-4000-8000-000000000012";
// a well-formed id that no fixture process has
export const UNKNOWN_PROCESS_ID: string = "c0000000-0000-4000-8000-0000000000ff";

// the package repository in yarddog-config/tests/fixtures/config/package-repositories, which every fixture project takes
// its package from
export const PACKAGE_REPOSITORY_ID: string = "d0000000-0000-4000-8000-000000000001";
// a well-formed id that no fixture package repository has
export const UNKNOWN_PACKAGE_REPOSITORY_ID: string = "d0000000-0000-4000-8000-0000000000ff";
