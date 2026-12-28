import type { EntitySchema } from "@mikro-orm/core";
import * as workdogRuntimeSchemasModule from "@quantgebra/workdog-runtime/records/workdog-runtime-schemas.js";
import { ConfigBlobRecordSchema } from "./ConfigBlobRecord.js";
import { ConfigSnapshotRecordSchema } from "./ConfigSnapshotRecord.js";
import { DeploymentRecordSchema } from "./DeploymentRecord.js";
import { ReleasePackageRecordSchema } from "./ReleasePackageRecord.js";
import { ReleaseRecordSchema } from "./ReleaseRecord.js";

// =====================================================================================================================
// how every record of the runtime is stored: WorkDog's process/step runs, step outputs, worker tokens, worker step
// leases, config repositories and work items, alongside YardDog's releases, release packages, config snapshots/blobs,
// and deployments
export const RUNTIME_SCHEMAS: EntitySchema[] = [
    ...workdogRuntimeSchemasModule.WORKDOG_RUNTIME_SCHEMAS,
    ReleaseRecordSchema,
    ReleasePackageRecordSchema,
    ConfigSnapshotRecordSchema,
    ConfigBlobRecordSchema,
    DeploymentRecordSchema,
];
