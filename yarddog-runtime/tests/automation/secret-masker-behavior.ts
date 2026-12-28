import { test } from "vitest";
import * as assert from "node:assert/strict";
import { SecretMasker } from "@quantgebra/workdog-runtime/logging/secret-masker.js";

// =====================================================================================================================
// everything that comes out of a masker for the pieces that go in, including what is held back at the end
function maskedPieces(secrets: string[], pieces: Array<string | Buffer>): string {
    const masker: SecretMasker = new SecretMasker(secrets);
    let out: string = "";

    for (const piece of pieces) {
        out += masker.mask(piece);
    }

    return out + masker.flush();
}

test("a secret is hidden wherever it appears", aSecretIsHiddenWhereverItIs);
test("a secret split across pieces is still hidden", aSecretCutInTwoByThePiecesIsStillHidden);
test("several secrets are hidden and the longest wins", severalSecretsAreHiddenAndTheLongestFirst);
test("text that is not secret is left unchanged", whatIsNotASecretIsLeftAsItIs);
test("characters split across byte pieces are preserved", charactersCutInTwoByThePiecesAreKept);

// =====================================================================================================================
function aSecretIsHiddenWhereverItIs(): void {
    assert.equal(maskedPieces(["s3cret-value"], ["token is s3cret-value."]), "token is ***.");
    assert.equal(maskedPieces(["s3cret-value"], ["s3cret-values3cret-value"]), "******");
    assert.equal(maskedPieces(["s3cret-value"], ["a\ns3cret-value\nb\n"]), "a\n***\nb\n");
    assert.equal(maskedPieces(["s3cret-value"], []), "");
    assert.equal(maskedPieces(["s3cret-value"], ["nothing to hide"]), "nothing to hide");

    // characters that mean something in a pattern mean nothing here
    const oddSecret: string = "a.b*c+(d)[e]|f$";

    assert.equal(maskedPieces([oddSecret], [`x ${oddSecret} y aXb*c+(d)[e]|f$`]), "x *** y aXb*c+(d)[e]|f$");
}

// =====================================================================================================================
function aSecretCutInTwoByThePiecesIsStillHidden(): void {
    const secret: string = "abcdef-secret-ghijkl";
    const text: string = `before ${secret} after, and again ${secret}`;
    const expectedText: string = "before *** after, and again ***";

    // cut into two at every position, and into pieces of every size
    for (let cut: number = 0; cut <= text.length; cut += 1) {
        assert.equal(maskedPieces([secret], [text.slice(0, cut), text.slice(cut)]), expectedText, `cut at ${cut}`);
    }

    for (let size: number = 1; size <= 7; size += 1) {
        const pieces: string[] = [];

        for (let start: number = 0; start < text.length; start += size) {
            pieces.push(text.slice(start, start + size));
        }

        assert.equal(maskedPieces([secret], pieces), expectedText, `pieces of ${size}`);
    }

    // what could be the start of a secret is held back until the next piece, and written when nothing more is coming
    const masker: SecretMasker = new SecretMasker([secret]);
    const heldLength: number = secret.length - 1;
    const line: string = "a line of output that is long enough";

    assert.equal(masker.mask("tail"), "");
    assert.equal(masker.mask(line), `tail${line}`.slice(0, `tail${line}`.length - heldLength));
    assert.equal(masker.flush(), `tail${line}`.slice(`tail${line}`.length - heldLength));
    assert.equal(masker.flush(), "");
}

// =====================================================================================================================
function severalSecretsAreHiddenAndTheLongestFirst(): void {
    assert.equal(maskedPieces(["alpha-one", "beta-two"], ["alpha-one and beta-two"]), "*** and ***");
    assert.equal(
        maskedPieces(["password", "password-with-more"], ["x password-with-more y password z"]),
        "x *** y *** z",
    );
    assert.equal(maskedPieces(["same-secret", "same-secret"], ["same-secret"]), "***");
}

// =====================================================================================================================
function whatIsNotASecretIsLeftAsItIs(): void {
    const none: SecretMasker = new SecretMasker([]);
    const shortSecretMasker: SecretMasker = new SecretMasker(["a", "ab", "abc", ""]);

    assert.equal(none.isActive, false);
    assert.equal(shortSecretMasker.isActive, false);
    assert.equal(maskedPieces(["a", "abc"], ["a banana abc"]), "a banana abc");
    assert.equal(new SecretMasker(["abcd"]).isActive, true);
    assert.equal(maskedPieces(["abcd"], ["abc abcd"]), "abc ***");
}

// =====================================================================================================================
function charactersCutInTwoByThePiecesAreKept(): void {
    const secret: string = "sécrét-ünï";
    const bytes: Buffer = Buffer.from(`pre ${secret} post ✓ done`, "utf8");

    for (let cut: number = 1; cut < bytes.length; cut += 1) {
        assert.equal(
            maskedPieces([secret], [bytes.subarray(0, cut), bytes.subarray(cut)]),
            "pre *** post ✓ done",
            `cut at ${cut}`,
        );
    }
}
