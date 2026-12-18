import * as fs from "node:fs";

function requiredInput(envName, label) {
    const value = (process.env[envName] ?? "").trim();

    if (value === "") {
        throw new Error(`Missing required input: ${label} (${envName}).`);
    }

    return value;
}

function appendOutput(name, value) {
    const outputPath = process.env.GITHUB_OUTPUT;

    if (outputPath && value !== undefined && value !== null) {
        fs.appendFileSync(outputPath, `${name}=${String(value)}\n`, "utf8");
    }
}

function appendSummary(markdown) {
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;

    if (summaryPath) {
        fs.appendFileSync(summaryPath, `${markdown}\n`, "utf8");
    }
}

async function main() {
    const baseUrl = requiredInput("INPUT_YARDDOG_URL", "yarddog-url").replace(/\/+$/, "");
    const repository = requiredInput("INPUT_REPOSITORY", "repository");
    const webhookSecret = (process.env.INPUT_WEBHOOK_SECRET ?? "").trim();
    const apiKey = (process.env.INPUT_API_KEY ?? "").trim();
    const shouldWait = (process.env.INPUT_WAIT ?? "true").trim().toLowerCase() !== "false";

    if (webhookSecret === "" && apiKey === "") {
        throw new Error("Provide either webhook-secret (whsec_...) or api-key (yd_...).");
    }

    const encodedRepository = encodeURIComponent(repository);
    const waitQuery = shouldWait ? "?wait=true" : "";
    const endpointUrl = webhookSecret !== ""
        ? `${baseUrl}/api/webhooks/config-repositories/${encodedRepository}${waitQuery}`
        : `${baseUrl}/api/config-repositories/${encodedRepository}/sync${waitQuery}`;
    const bearerSecret = webhookSecret !== "" ? webhookSecret : apiKey;

    const response = await fetch(endpointUrl, {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${bearerSecret}`,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        body: JSON.stringify({ wait: shouldWait }),
    });

    const rawText = await response.text();
    let payload = null;

    try {
        payload = rawText !== "" ? JSON.parse(rawText) : null;
    }
    catch {
        payload = null;
    }

    if (response.status === 422 && payload && payload.status === "failed") {
        const problems = Array.isArray(payload.problems) ? payload.problems : [];
        const problemLines = problems.map((problem) => `- \`${problem}\``).join("\n");

        for (const problem of problems) {
            console.error(`::error::YardDog config validation failed: ${problem}`);
        }

        appendSummary([
            `### YardDog Config Sync Rejected (\`${repository}\`)`,
            "",
            payload.message ?? "The fetched configuration is invalid; the previous configuration remains active.",
            "",
            problemLines,
        ].join("\n"));

        throw new Error(
            `YardDog rejected the configuration in "${repository}": ${payload.message ?? "invalid_configuration"}`
            + (problems.length > 0 ? `\n${problems.join("\n")}` : ""),
        );
    }

    if (!response.ok) {
        const errorMessage = payload?.message ?? payload?.error ?? (rawText || `HTTP ${response.status}`);
        throw new Error(`YardDog sync failed (HTTP ${response.status}): ${errorMessage}`);
    }

    const status = payload?.status ?? "queued";
    const workItemId = payload?.workItemId ?? "";
    const commit = payload?.commit ?? "";
    const wasAlreadyQueued = Boolean(payload?.wasAlreadyQueued);
    const repoName = payload?.repository?.name ?? repository;
    const repoId = payload?.repository?.id ?? "";
    const detailUrl = repoId !== "" ? `${baseUrl}/config/${repoId}` : `${baseUrl}/config`;

    appendOutput("status", status);
    appendOutput("work_item_id", workItemId);
    appendOutput("commit", commit);
    appendOutput("was_already_queued", String(wasAlreadyQueued));

    console.log(
        `YardDog config repository "${repoName}" ${status}`
        + (commit !== "" ? ` at commit ${commit}` : "")
        + (workItemId !== "" ? ` (workItemId: ${workItemId})` : ""),
    );

    appendSummary([
        `### YardDog Config Sync (\`${repoName}\`)`,
        "",
        `- **Status**: \`${status}\``,
        commit !== "" ? `- **Active commit**: \`${commit}\`` : null,
        `- **Repository**: [${repoName}](${detailUrl})`,
    ].filter(Boolean).join("\n"));
}

main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
});
