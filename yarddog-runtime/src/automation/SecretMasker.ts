import { StringDecoder } from "node:string_decoder";

// =====================================================================================================================
// hides secrets in text that arrives in pieces, such as what a step prints. A secret is replaced by *** wherever it is,
// even when the pieces cut it in two, which is done by holding back the last few characters of what has arrived until
// the next piece shows whether a secret goes on in it. What is held back is let go by flush, when nothing more is
// coming. A secret that is shorter than a few characters is not hidden, since it would hide everything else too, and
// only the secrets as they are given are hidden, not what is made of them (such as a base64 copy of one).
export class SecretMasker {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // what a secret is replaced with
    public static readonly MASK: string = "***";
    // the shortest secret that is hidden
    public static readonly MINIMUM_LENGTH: number = 4;

    // -----------------------------------------------------------------------------------------------------------------
    // the characters of a secret as a pattern, so that none of them is taken for the syntax of one
    private static literal(text: string): string {
        return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // finds any of the secrets, the longest first so that one that contains another is hidden whole; null when there is
    // nothing to hide
    private readonly pattern: RegExp | null;
    // how many characters are held back: one less than the longest secret
    private readonly holdBack: number;
    // what has arrived and is held back, with the secrets in it already hidden
    private carry: string = "";
    // puts together characters that arrive cut in the middle
    private readonly decoder: StringDecoder = new StringDecoder("utf8");

    // -----------------------------------------------------------------------------------------------------------------
    constructor(secrets: string[]) {
        const usableSecrets: string[] = [...new Set(secrets)]
            .filter((secret) => secret.length >= SecretMasker.MINIMUM_LENGTH)
            .sort((first, second) => second.length - first.length);

        this.pattern = null;
        this.holdBack = 0;

        if (usableSecrets.length > 0) {
            this.pattern = new RegExp(usableSecrets.map((secret) => SecretMasker.literal(secret)).join("|"), "g");
            this.holdBack = (usableSecrets[0]?.length ?? 1) - 1;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether there is anything to hide
    public get active(): boolean {
        return this.pattern !== null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the text that can be written now for a piece that arrived: everything but the end, which may be the start of a
    // secret that goes on in the next piece
    public mask(piece: string | Buffer): string {
        let text: string = "";

        if (typeof piece === "string") {
            text = piece;
        }
        else {
            text = this.decoder.write(piece);
        }

        const allText: string = this.hidden(this.carry + text);
        const writableLength: number = Math.max(0, allText.length - this.holdBack);

        this.carry = allText.slice(writableLength);

        return allText.slice(0, writableLength);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what is held back, when nothing more is coming
    public flush(): string {
        const result: string = this.hidden(this.carry + this.decoder.end());

        this.carry = "";

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the secrets hidden in text
    private hidden(text: string): string {
        let result: string = text;

        if (this.pattern !== null) {
            result = text.replace(this.pattern, SecretMasker.MASK);
        }

        return result;
    }
}
