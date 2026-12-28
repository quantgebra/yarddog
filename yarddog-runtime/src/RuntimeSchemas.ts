import type { EntitySchema } from "@mikro-orm/core";
import * as workdogRuntimeSchemasModule from "@quantgebra/workdog-runtime/records/workdog-runtime-schemas.js";
import { ConfigBlobRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { ConfigSnapshotRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { DeploymentRecordSchema } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { ReleasePackageRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ReleasePackageRecord.ts";
import { ReleaseRecordSchema } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";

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
