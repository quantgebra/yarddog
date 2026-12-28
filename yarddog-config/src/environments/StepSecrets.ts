import type {
    ActionInputValue,
    ActionReference,
} from "@quantgebra/workdog-config/actions/action-reference.js";
import * as automationSubjectModule from "@quantgebra/workdog-config/automation/automation-subject.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { Step } from "@quantgebra/workdog-config/automation/step.js";
import * as variablesModule from "@quantgebra/workdog-config/execution/variables.js";
import { HttpStep } from "@quantgebra/workdog-plugins/quantgebra/step/http/http-step.js";
import { RunStep } from "@quantgebra/workdog-plugins/quantgebra/step/run/run-step.js";

// =====================================================================================================================
// collects the names of all server-held value secrets referenced by one step (RunStep env, HttpStep headers/bearer, or
// ActionStep with-input { secret })
export function secretNamesInStep<TSubject>(step: Step<TSubject>): string[] {
    const result: string[] = [];

    if (step instanceof RunStep) {
        for (const name of variablesModule.secretNamesIn(step.envVariables)) {
            if (!result.includes(name)) {
                result.push(name);
            }
        }
    }
    else if (step instanceof HttpStep) {
        for (const name of variablesModule.secretNamesIn(step.settings.headers)) {
            if (!result.includes(name)) {
                result.push(name);
            }
        }

        if (step.settings.bearerSecretName !== null && !result.includes(step.settings.bearerSecretName)) {
            result.push(step.settings.bearerSecretName);
        }
    }
    else if (automationSubjectModule.isInspectableActionStep(step)) {
        for (const inputValue of Object.values(step.withInputs)) {
            if (isSecretInputObject(inputValue) && !result.includes(inputValue.secret)) {
                result.push(inputValue.secret);
            }
        }
    }

    return result;
}

// =====================================================================================================================
// collects the names of all external action repositories referenced by ActionSteps in a process
export function actionRepositoryNamesInProcess<TSubject>(processItem: Process<TSubject>): string[] {
    const result: string[] = [];

    for (const step of processItem.steps) {
        if (automationSubjectModule.isInspectableActionStep(step)) {
            const reference: ActionReference = step.actionReference;

            if (reference.kind === "npm" || reference.kind === "repository") {
                if (!result.includes(reference.repositoryName)) {
                    result.push(reference.repositoryName);
                }
            }
        }
    }

    return result;
}

// =====================================================================================================================
// collects the names of all local actions referenced by ActionSteps in a process
export function localActionNamesInProcess<TSubject>(processItem: Process<TSubject>): string[] {
    const result: string[] = [];

    for (const step of processItem.steps) {
        if (automationSubjectModule.isInspectableActionStep(step)) {
            if (step.actionReference.kind === "local" && !result.includes(step.actionReference.actionName)) {
                result.push(step.actionReference.actionName);
            }
        }
    }

    return result;
}

// =====================================================================================================================
// checks whether an ActionStep with-input value is a { secret: string } binding
function isSecretInputObject(value: ActionInputValue): value is { secret: string } {
    const result: boolean = typeof value === "object" && value !== null && "secret" in value;

    return result;
}
