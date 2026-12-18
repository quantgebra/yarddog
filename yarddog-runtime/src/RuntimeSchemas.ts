import type { EntitySchema } from "@mikro-orm/core";
import { ConfigBlobRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { ConfigRepositoryRecordSchema } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import { ConfigSnapshotRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { DeploymentRecordSchema } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { ProcessRunSchema } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { ReleasePackageRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ReleasePackageRecord.ts";
import { ReleaseRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import { StepRunSchema } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import { WorkItemRecordSchema } from "@quantgebra/yarddog-runtime/work/WorkItemRecord.ts";

// =====================================================================================================================
// how every record of the runtime is stored: the runs of processes and their steps, the releases, deployments and
// snapshots of configuration, the config repositories that the configuration is read from, and the work items that
// requests leave to the worker. It is at the root of the runtime since it depends on both of its branches. A database
// that is to keep the records of the runtime registers these, along with the schemas of whatever else it keeps.
export const RUNTIME_SCHEMAS: EntitySchema[] = [
    ConfigRepositoryRecordSchema,
    ReleaseRecordSchema,
    ReleasePackageRecordSchema,
    ConfigSnapshotRecordSchema,
    ConfigBlobRecordSchema,
    DeploymentRecordSchema,
    ProcessRunSchema,
    StepRunSchema,
    WorkItemRecordSchema,
];
