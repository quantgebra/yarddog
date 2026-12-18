import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { StepLogWriter } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";
import type { StepLogTail } from "@quantgebra/yarddog-runtime/automation/StepLogWriter.ts";

test(
    "per-stream byte cap truncates stdout with a notice while stderr stays independent",
    perStreamByteCapTruncatesStdoutWhileStderrStaysIndependent,
);
test(
    "secret masking hides secrets written up to the per-stream truncation boundary",
    secretMaskingWorksUpToTruncationBoundary,
);
test(
    "readTail returns full text within limit and only trailing bytes when larger",
    readTailBoundsLargeFilesWithoutTruncatingSmallFiles,
);
test(
    "logFailureBlock bounds oversized stream files to MAXIMUM_FAILURE_TAIL_BYTES",
    logFailureBlockReturnsBoundedTailWithTruncationHeader,
);

// =====================================================================================================================
async function perStreamByteCapTruncatesStdoutWhileStderrStaysIndependent(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-steplog-cap-"));

    try {
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: tempRoot,
            deploymentId: "run-cap",
            stepRunId: "01-noisy-step",
            maximumLogBytes: 64,
        });

        logWriter.writeStdout("0123456789abcdef0123456789abcdef");
        logWriter.writeStdout(Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789extra-beyond-cap", "utf8"));
        logWriter.writeStdout("further output after truncation is ignored");
        logWriter.writeStderr("independent stderr line\n");
        await logWriter.waitForWrites();

        const stdoutDiskText: string = await fs.readFile(logWriter.stdoutPath, "utf8");
        const stderrDiskText: string = await fs.readFile(logWriter.stderrPath, "utf8");
        const expectedStdout: string =
            "0123456789abcdef0123456789abcdefABCDEFGHIJKLMNOPQRSTUVWXYZ012345"
            + "\n[yarddog: step output truncated after 64 bytes]\n";

        assert.equal(stdoutDiskText, expectedStdout);
        assert.equal(stderrDiskText, "independent stderr line\n");
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
async function secretMaskingWorksUpToTruncationBoundary(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-steplog-mask-"));

    try {
        const secret: string = "super-secret-token";
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: tempRoot,
            deploymentId: "run-mask",
            stepRunId: "01-secret-step",
            maximumLogBytes: 40,
        });
        logWriter.maskSecrets([secret]);

        logWriter.writeStdout("token=super-");
        logWriter.writeStdout("secret-token and then output that runs past forty bytes " + secret);
        await logWriter.waitForWrites();

        const stdoutDiskText: string = await fs.readFile(logWriter.stdoutPath, "utf8");
        assert.equal(stdoutDiskText.includes(secret), false);
        assert.equal(stdoutDiskText.startsWith("token=*** and then "), true);
        assert.equal(
            stdoutDiskText,
            "token=*** and then output that runs past"
                + "\n[yarddog: step output truncated after 40 bytes]\n",
        );
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
async function readTailBoundsLargeFilesWithoutTruncatingSmallFiles(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-steplog-tail-"));

    try {
        const emptyPath: string = path.join(tempRoot, "empty.log");
        await fs.writeFile(emptyPath, "");
        const emptyTail: StepLogTail = await StepLogWriter.readTail(emptyPath, 128);
        assert.deepEqual(
            emptyTail,
            {
                text: "",
                isTruncated: false,
                totalBytes: 0,
            },
        );

        const smallPath: string = path.join(tempRoot, "small.log");
        await fs.writeFile(smallPath, "short log output\n");
        const smallTail: StepLogTail = await StepLogWriter.readTail(smallPath, 128);
        assert.deepEqual(
            smallTail,
            {
                text: "short log output\n",
                isTruncated: false,
                totalBytes: 17,
            },
        );

        const largePath: string = path.join(tempRoot, "large.log");
        const largeContent: string = `${"a".repeat(300)}TAIL-MARKER-END\n`;
        await fs.writeFile(largePath, largeContent);
        const largeTail: StepLogTail = await StepLogWriter.readTail(largePath, 64);
        assert.equal(largeTail.isTruncated, true);
        assert.equal(largeTail.totalBytes, Buffer.byteLength(largeContent, "utf8"));
        assert.equal(Buffer.byteLength(largeTail.text, "utf8"), 64);
        assert.equal(largeTail.text.endsWith("TAIL-MARKER-END\n"), true);
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
async function logFailureBlockReturnsBoundedTailWithTruncationHeader(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-steplog-fail-"));

    try {
        const logWriter: StepLogWriter = await StepLogWriter.create({
            rootDirectory: tempRoot,
            deploymentId: "run-failure",
            stepRunId: "01-failing-step",
        });

        const prefixText: string = "EARLY-STDOUT-LINE-NOT-IN-TAIL\n";
        const suffixText: string = "\nFINAL-STDOUT-FAILURE-TAIL";
        const middlePadding: string = "x".repeat(StepLogWriter.MAXIMUM_FAILURE_TAIL_BYTES + 1024);
        const fullStdout: string = `${prefixText}${middlePadding}${suffixText}`;
        const totalStdoutBytes: number = Buffer.byteLength(fullStdout, "utf8");

        logWriter.writeStdout(fullStdout);
        logWriter.writeStderr("concise stderr message");
        const failureBlock: string = await logWriter.logFailureBlock();

        const expectedHeader: string =
            `(showing last ${StepLogWriter.MAXIMUM_FAILURE_TAIL_BYTES} of ${totalStdoutBytes} bytes)\n`;
        assert.equal(failureBlock.includes(expectedHeader), true);
        assert.equal(failureBlock.includes("FINAL-STDOUT-FAILURE-TAIL"), true);
        assert.equal(failureBlock.includes("EARLY-STDOUT-LINE-NOT-IN-TAIL"), false);
        assert.equal(failureBlock.includes("concise stderr message"), true);
        assert.equal(
            failureBlock.includes(`(showing last ${StepLogWriter.MAXIMUM_FAILURE_TAIL_BYTES} of 22 bytes)`),
            false,
        );
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}
