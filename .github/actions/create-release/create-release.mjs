#!/usr/bin/env node
// Creates a digest-pinned YardDog release (and optionally queues a deployment) via YardDog's REST API.
// Zero external dependencies; uses Node's built-in fetch and fs modules.

import * as fs from "node:fs";

/**
 * Parses an `alias=value` list (separated by newlines or commas) or a JSON object string into a key-value map.
 * When `allowBareSingleAlias` is non-null and a single bare value without `=` is given, binds it to that alias.
 */
function parseKeyValueMap(rawText, fieldLabel, allowBareSingleAlias = null) {
    const trimmed = (rawText ?? "").trim();

    if (trimmed === "") {
        return {};
    }

    if (trimmed.startsWith("{")) {
        let parsed;
        try {
            parsed = JSON.parse(trimmed);
        }
        catch (error) {
            throw new Error(`Invalid JSON in ${fieldLabel}: ${error instanceof Error ? error.message : String(error)}`);
        }

        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error(`${fieldLabel} JSON must be an object mapping package aliases to values.`);
        }

        const out = {};
        for (const [key, val] of Object.entries(parsed)) {
            out[key.trim()] = String(val).trim();
        }
        return out;
    }

    const entries = trimmed
        .split(/[\r\n,]+/)
        .map((part) => part.trim())
        .filter((part) => part !== "");

    if (entries.length === 1 && !entries[0].includes("=") && allowBareSingleAlias !== null) {
        return { [allowBareSingleAlias]: entries[0] };
    }

    const out = {};
    for (const entry of entries) {
        const eqIndex = entry.indexOf("=");
        if (eqIndex <= 0 || eqIndex === entry.length - 1) {
            throw new Error(
                `Invalid entry "${entry}" in ${fieldLabel}; expected "alias=value" (for example "app=1.0.0-42-abc1234").`,
            );
        }
        const alias = entry.slice(0, eqIndex).trim();
        const value = entry.slice(eqIndex + 1).trim();
        out[alias] = value;
    }

    return out;
}

function appendGithubOutput(name, value) {
    const outputPath = process.env.GITHUB_OUTPUT;
    if (outputPath) {
        fs.appendFileSync(outputPath, `${name}=${value}\n`, "utf8");
    }
}

function appendStepSummary(markdown) {
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
        fs.appendFileSync(summaryPath, `${markdown}\n`, "utf8");
    }
}

async function callYardDog(baseUrl, apiKey, method, path, body) {
    const url = `${baseUrl}${path}`;
    const response = await fetch(url, {
        method,
        headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = null;

    try {
        json = text !== "" ? JSON.parse(text) : null;
    }
    catch {
        json = null;
    }

    return { status: response.status, json, text };
}

async function main() {
    const rawBaseUrl = (process.env.INPUT_YARDDOG_URL ?? "").trim().replace(/\/+$/, "");
    const apiKey = (process.env.INPUT_API_KEY ?? "").trim();
    const project = (process.env.INPUT_PROJECT ?? "").trim();
    const rawPackages = process.env.INPUT_PACKAGES ?? "";
    const rawDigests = process.env.INPUT_DIGESTS ?? "";
    const version = (process.env.INPUT_VERSION ?? "").trim();
    const explicitNote = (process.env.INPUT_NOTE ?? "").trim();
    const deployTo = (process.env.INPUT_DEPLOY_TO ?? "").trim();
    const deployNote = (process.env.INPUT_DEPLOY_NOTE ?? "").trim();
    const ignoreExisting = (process.env.INPUT_IGNORE_EXISTING ?? "false").trim().toLowerCase() === "true";

    if (rawBaseUrl === "") {
        throw new Error("yarddog-url is required.");
    }
    if (apiKey === "") {
        throw new Error("api-key is required.");
    }
    if (project === "") {
        throw new Error("project is required.");
    }

    const packageVersions = parseKeyValueMap(rawPackages, "packages");
    const aliases = Object.keys(packageVersions);

    if (aliases.length === 0) {
        throw new Error("packages must specify at least one alias=version pair.");
    }

    const singleAlias = aliases.length === 1 ? aliases[0] : null;
    const packageDigests = parseKeyValueMap(rawDigests, "digests", singleAlias);

    let defaultNote = "";
    if (process.env.GITHUB_REPOSITORY && process.env.GITHUB_SHA) {
        const shortSha = process.env.GITHUB_SHA.slice(0, 7);
        const runUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID
            ? ` (${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID})`
            : "";
        defaultNote = `Published by GitHub Actions from ${process.env.GITHUB_REPOSITORY}@${shortSha}${runUrl}`;
    }

    const releasePayload = {
        project,
        packageVersions,
    };

    if (Object.keys(packageDigests).length > 0) {
        releasePayload.packageDigests = packageDigests;
    }
    if (version !== "") {
        releasePayload.version = version;
    }
    if (explicitNote !== "" || defaultNote !== "") {
        releasePayload.note = explicitNote !== "" ? explicitNote : defaultNote;
    }

    const createResult = await callYardDog(rawBaseUrl, apiKey, "POST", "/api/releases", releasePayload);
    let release = null;

    if (createResult.status === 201 && createResult.json) {
        release = createResult.json;
        console.log(`Created YardDog release ${release.version} (${release.id}) for project "${release.project?.name ?? project}".`);
    }
    else if (createResult.status === 409 && ignoreExisting && createResult.json?.releaseId) {
        const existingId = createResult.json.releaseId;
        const getExisting = await callYardDog(rawBaseUrl, apiKey, "GET", `/api/releases/${existingId}`);
        if (getExisting.status !== 200 || !getExisting.json) {
            throw new Error(`Release already exists (${existingId}), and fetching it failed with HTTP ${getExisting.status}.`);
        }
        release = getExisting.json;
        console.log(`YardDog release ${release.version} (${release.id}) already exists; continuing because ignore-existing=true.`);
    }
    else {
        const detail = createResult.json?.message ?? createResult.json?.error ?? createResult.text;
        throw new Error(`Failed to create YardDog release (HTTP ${createResult.status}): ${detail}`);
    }

    const releaseUrl = `${rawBaseUrl}/releases/${release.id}`;
    appendGithubOutput("release_id", release.id);
    appendGithubOutput("release_version", release.version);
    appendGithubOutput("release_url", releaseUrl);

    let deployment = null;
    let deploymentUrl = "";

    if (deployTo !== "") {
        const deployPayload = {
            releaseId: release.id,
            environment: deployTo,
        };
        if (deployNote !== "") {
            deployPayload.note = deployNote;
        }

        const deployResult = await callYardDog(rawBaseUrl, apiKey, "POST", "/api/deployments", deployPayload);
        if (deployResult.status !== 202 || !deployResult.json) {
            const detail = deployResult.json?.message ?? deployResult.json?.error ?? deployResult.text;
            throw new Error(`Release ${release.version} was created (${release.id}), but deploying to "${deployTo}" failed (HTTP ${deployResult.status}): ${detail}`);
        }

        deployment = deployResult.json;
        deploymentUrl = `${rawBaseUrl}/deployments/${deployment.id}`;
        console.log(`Queued deployment ${deployment.id} of ${release.version} to ${deployment.environment?.name ?? deployTo}.`);
    }

    appendGithubOutput("deployment_id", deployment?.id ?? "");
    appendGithubOutput("deployment_url", deploymentUrl);

    const packageLines = (release.packages ?? [])
        .map((pkg) => `- \`${pkg.alias}\` (\`${pkg.name}\`): \`${pkg.version}\`${pkg.digest ? ` @ \`${pkg.digest}\`` : ""}`)
        .join("\n");
    const deploySummary = deployment
        ? `\n- **Deployment**: [${deployment.environment?.name ?? deployTo} (${deployment.status})](${deploymentUrl})`
        : "";

    appendStepSummary(
        `### YardDog Release Registered\n`
        + `- **Project**: ${release.project?.name ?? project}\n`
        + `- **Release**: [${release.version}](${releaseUrl})\n`
        + `${deploySummary}\n`
        + `${packageLines}\n`,
    );
}

main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
});
