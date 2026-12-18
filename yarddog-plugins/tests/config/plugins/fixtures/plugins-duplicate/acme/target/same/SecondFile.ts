import { ExampleKindPlugin } from "@quantgebra/yarddog-plugins/tests/support/ExampleKindPlugin.ts";

// =====================================================================================================================
// two files of one plugin folder each export a plugin class with this name, so both would have the same type name,
// which the registry must refuse
export class DuplicateTargetPlugin extends ExampleKindPlugin {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
}
