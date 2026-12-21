import * as crypto from "node:crypto";
import * as fs from "node:fs";
import type { Dirent } from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

// =====================================================================================================================
// the summary of one skill shipped with the server: its frontmatter name and description, and the relative posix paths
// of every file in its directory
export type SkillSummary = {
    name: string;
    description: string;
    files: string[];
};

// =====================================================================================================================
// one skill entry in an Agent Skills Discovery v0.2.0 index document
export type SkillDiscoveryEntryJsonType = {
    name: string;
    type: "skill-md" | "archive";
    description: string;
    url: string;
    digest: string;
};

// =====================================================================================================================
// an Agent Skills Discovery v0.2.0 index document served at /.well-known/agent-skills/index.json
export type SkillDiscoveryIndexJsonType = {
    $schema: string;
    skills: SkillDiscoveryEntryJsonType[];
};

// =====================================================================================================================
// one file belonging to a skill, ready to be written into a tar archive at its skill-root-relative path
type SkillArchiveFile = {
    archivePath: string;
    content: Buffer;
};

// =====================================================================================================================
// one packaged skill kept in memory: its summary, raw files by relative path, per-skill .tar.gz archive, and digests
type PackagedSkill = {
    summary: SkillSummary;
    filesByPath: ReadonlyMap<string, Buffer>;
    archiveBytes: Buffer;
    archiveDigest: string;
    skillMarkdownDigest: string;
};

// =====================================================================================================================
// the frontmatter metadata read from a SKILL.md file
type SkillFrontmatter = {
    name: string;
    description: string;
};

// =====================================================================================================================
// a tar entry path split across POSIX ustar's 100-byte name field and 155-byte prefix field
type UstarPathParts = {
    name: string;
    prefix: string;
};

// =====================================================================================================================
// size of each block in a POSIX ustar archive
const TAR_BLOCK_BYTES: number = 512;
// fixed timestamp (2023-11-14T22:13:20Z) so archives built from the same files have deterministic bytes without zero
// timestamps that some tar extractors warn about
const DETERMINISTIC_MTIME_SECONDS: number = 1_700_000_000;
// permissions of directories and regular files inside a per-skill archive
const DIRECTORY_MODE_OCTAL: number = 0o755;
const FILE_MODE_OCTAL: number = 0o644;
// matches the YAML frontmatter block at the start of a SKILL.md file
const FRONTMATTER_REGEXP: RegExp = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

// =====================================================================================================================
// reads the agent skills shipped with the server, builds each skill's deterministic .tar.gz bundle and sha256 digest,
// and produces the Agent Skills Discovery v0.2.0 index consumed by `npx skills`
export class SkillsArchive {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // schema URL required by the Agent Skills Discovery v0.2.0 specification
    public static readonly DISCOVERY_SCHEMA_URL: string = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";

    // -----------------------------------------------------------------------------------------------------------------
    // loads every skill subfolder containing SKILL.md from the given directory and builds its per-skill archive and
    // discovery metadata
    public static fromDirectory(skillsDirectory: string): SkillsArchive {
        let result: SkillsArchive = new SkillsArchive([]);
        const doesDirectoryExist: boolean = fs.existsSync(skillsDirectory);

        if (doesDirectoryExist) {
            const entries: Dirent[] = fs.readdirSync(skillsDirectory, { withFileTypes: true });
            const skillDirectoryEntries: Dirent[] = entries
                .filter((entry) => SkillsArchive.isVisibleSkillDirectory(skillsDirectory, entry))
                .sort((left, right) => left.name.localeCompare(right.name));
            const packagedSkills: PackagedSkill[] = [];

            for (const directoryEntry of skillDirectoryEntries) {
                const skillFolderName: string = directoryEntry.name;
                const skillRoot: string = path.join(skillsDirectory, skillFolderName);
                const skillMarkdownPath: string = path.join(skillRoot, "SKILL.md");
                const skillMarkdownBytes: Buffer = fs.readFileSync(skillMarkdownPath);
                const frontmatter: SkillFrontmatter = SkillsArchive.parseFrontmatter(
                    skillMarkdownBytes.toString("utf8"),
                    skillFolderName,
                );
                const relativeFiles: string[] = [];
                const directoryArchivePaths: string[] = [];
                const archiveFiles: SkillArchiveFile[] = [];
                const filesByPath: Map<string, Buffer> = new Map();

                SkillsArchive.collectFiles(
                    skillRoot,
                    "",
                    relativeFiles,
                    directoryArchivePaths,
                    archiveFiles,
                    filesByPath,
                );

                const archiveBytes: Buffer = SkillsArchive.buildGzippedTar(directoryArchivePaths, archiveFiles);
                const summary: SkillSummary = {
                    name: frontmatter.name,
                    description: frontmatter.description,
                    files: relativeFiles,
                };

                packagedSkills.push({
                    summary,
                    filesByPath,
                    archiveBytes,
                    archiveDigest: SkillsArchive.sha256DigestOf(archiveBytes),
                    skillMarkdownDigest: SkillsArchive.sha256DigestOf(skillMarkdownBytes),
                });
            }

            result = new SkillsArchive(packagedSkills);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // formats a sha256:<64 hex> content digest for a skill file or archive
    private static sha256DigestOf(bytes: Buffer): string {
        const hexDigest: string = crypto.createHash("sha256").update(bytes).digest("hex");
        const result: string = `sha256:${hexDigest}`;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a directory entry is a non-hidden folder that holds a SKILL.md file
    private static isVisibleSkillDirectory(parentDirectory: string, entry: Dirent): boolean {
        const isVisibleDirectory: boolean = !entry.name.startsWith(".") && entry.isDirectory();
        let hasSkillMarkdown: boolean = false;

        if (isVisibleDirectory) {
            const candidatePath: string = path.join(parentDirectory, entry.name, "SKILL.md");

            if (fs.existsSync(candidatePath)) {
                hasSkillMarkdown = fs.statSync(candidatePath).isFile();
            }
        }

        const result: boolean = isVisibleDirectory && hasSkillMarkdown;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // extracts the name and description fields from YAML frontmatter, supporting single-line values and folded (> / >-)
    // multi-line scalars
    private static parseFrontmatter(markdown: string, fallbackName: string): SkillFrontmatter {
        let name: string = fallbackName;
        let description: string = "";
        const match: RegExpExecArray | null = FRONTMATTER_REGEXP.exec(markdown);

        if (match !== null) {
            const yamlBlock: string = match[1] ?? "";
            const lines: string[] = yamlBlock.split(/\r?\n/);
            let activeBlockField: "name" | "description" | null = null;
            const descriptionParts: string[] = [];

            for (const line of lines) {
                const isIndented: boolean = /^\s+/.test(line);

                if (isIndented && activeBlockField === "description") {
                    const trimmedPart: string = line.trim();

                    if (trimmedPart !== "") {
                        descriptionParts.push(trimmedPart);
                    }
                }
                else {
                    activeBlockField = null;
                    const colonIndex: number = line.indexOf(":");

                    if (colonIndex > 0) {
                        const key: string = line.slice(0, colonIndex).trim();
                        const rawValue: string = line.slice(colonIndex + 1).trim();
                        const isFoldedIndicator: boolean = rawValue === ">" || rawValue === ">-";
                        const isLiteralIndicator: boolean = rawValue === "|" || rawValue === "|-";
                        const isBlockScalar: boolean = isFoldedIndicator || isLiteralIndicator;
                        const hasInlineValue: boolean = !isBlockScalar && rawValue !== "";

                        if (key === "name") {
                            if (hasInlineValue) {
                                name = SkillsArchive.unquoteYamlScalar(rawValue);
                            }
                        }
                        else if (key === "description") {
                            if (isBlockScalar) {
                                activeBlockField = "description";
                            }
                            else if (rawValue !== "") {
                                descriptionParts.push(SkillsArchive.unquoteYamlScalar(rawValue));
                            }
                        }
                    }
                }
            }

            description = descriptionParts.join(" ");
        }

        return {
            name,
            description,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // strips surrounding single or double quotes from a simple YAML scalar value
    private static unquoteYamlScalar(rawValue: string): string {
        let result: string = rawValue;
        const hasDoubleQuotes: boolean = rawValue.startsWith("\"") && rawValue.endsWith("\"");
        const hasSingleQuotes: boolean = rawValue.startsWith("'") && rawValue.endsWith("'");
        const hasMatchingQuotes: boolean = hasDoubleQuotes || hasSingleQuotes;
        const isQuoted: boolean = hasMatchingQuotes && rawValue.length >= 2;

        if (isQuoted) {
            result = rawValue.slice(1, -1);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // walks a skill folder in alphabetical order, recording subdirectories and regular files relative to the skill root
    // (so SKILL.md sits at the top level of that skill's .tar.gz archive, as Agent Skills Discovery v0.2.0 requires)
    private static collectFiles(
        skillRoot: string,
        relativeDirectory: string,
        relativeFiles: string[],
        directoryArchivePaths: string[],
        archiveFiles: SkillArchiveFile[],
        filesByPath: Map<string, Buffer>,
    ): void {
        let currentDirectory: string = skillRoot;

        if (relativeDirectory !== "") {
            currentDirectory = path.join(skillRoot, relativeDirectory);
        }

        const entries: Dirent[] = fs.readdirSync(currentDirectory, { withFileTypes: true });
        const visibleEntries: Dirent[] = entries
            .filter((entry) => !entry.name.startsWith("."))
            .sort((left, right) => left.name.localeCompare(right.name));

        for (const entry of visibleEntries) {
            const childRelativePosix: string = relativeDirectory === ""
                ? entry.name
                : `${relativeDirectory}/${entry.name}`;

            if (entry.isDirectory()) {
                directoryArchivePaths.push(`${childRelativePosix}/`);
                SkillsArchive.collectFiles(
                    skillRoot,
                    childRelativePosix,
                    relativeFiles,
                    directoryArchivePaths,
                    archiveFiles,
                    filesByPath,
                );
            }
            else if (entry.isFile()) {
                const fullFilePath: string = path.join(currentDirectory, entry.name);
                const content: Buffer = fs.readFileSync(fullFilePath);

                relativeFiles.push(childRelativePosix);
                filesByPath.set(childRelativePosix, content);
                archiveFiles.push({
                    archivePath: childRelativePosix,
                    content,
                });
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a POSIX ustar tar archive from directory paths and file entries and compresses it with gzip
    private static buildGzippedTar(
        directoryArchivePaths: string[],
        archiveFiles: SkillArchiveFile[],
    ): Buffer {
        const blocks: Buffer[] = [];

        for (const directoryPath of directoryArchivePaths) {
            blocks.push(SkillsArchive.createTarHeader(directoryPath, 0, "5", DIRECTORY_MODE_OCTAL));
        }

        for (const archiveFile of archiveFiles) {
            blocks.push(
                SkillsArchive.createTarHeader(
                    archiveFile.archivePath,
                    archiveFile.content.byteLength,
                    "0",
                    FILE_MODE_OCTAL,
                ),
            );
            blocks.push(SkillsArchive.padToTarBlock(archiveFile.content));
        }

        return SkillsArchive.compressTar(blocks);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // appends the two zero-filled 512-byte end-of-archive blocks and compresses the tar stream with gzip
    private static compressTar(entryBlocks: Buffer[]): Buffer {
        const endOfArchive: Buffer = Buffer.alloc(TAR_BLOCK_BYTES * 2, 0);
        const tarBuffer: Buffer = Buffer.concat([...entryBlocks, endOfArchive]);
        const result: Buffer = zlib.gzipSync(tarBuffer);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // creates one 512-byte POSIX ustar header block for a directory (typeFlag "5") or regular file (typeFlag "0")
    private static createTarHeader(
        archivePath: string,
        sizeBytes: number,
        typeFlag: "0" | "5",
        modeOctal: number,
    ): Buffer {
        const result: Buffer = Buffer.alloc(TAR_BLOCK_BYTES, 0);
        const splitPath: UstarPathParts = SkillsArchive.splitUstarPath(archivePath);

        SkillsArchive.writeAsciiField(result, 0, 100, splitPath.name);
        SkillsArchive.writeOctalField(result, 100, 8, modeOctal, 7);
        SkillsArchive.writeOctalField(result, 108, 8, 0, 7);
        SkillsArchive.writeOctalField(result, 116, 8, 0, 7);
        SkillsArchive.writeOctalField(result, 124, 12, sizeBytes, 11);
        SkillsArchive.writeOctalField(result, 136, 12, DETERMINISTIC_MTIME_SECONDS, 11);
        // checksum calculation treats the 8-byte checksum field at 148..156 as ASCII spaces
        result.fill(0x20, 148, 156);
        SkillsArchive.writeAsciiField(result, 156, 1, typeFlag);
        SkillsArchive.writeAsciiField(result, 257, 6, "ustar\0");
        SkillsArchive.writeAsciiField(result, 263, 2, "00");
        SkillsArchive.writeAsciiField(result, 265, 32, "yarddog");
        SkillsArchive.writeAsciiField(result, 297, 32, "yarddog");

        if (splitPath.prefix !== "") {
            SkillsArchive.writeAsciiField(result, 345, 155, splitPath.prefix);
        }

        let checksum: number = 0;

        for (const byteValue of result) {
            checksum += byteValue;
        }

        const checksumText: string = `${checksum.toString(8).padStart(6, "0")}\0 `;
        SkillsArchive.writeAsciiField(result, 148, 8, checksumText);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fits an archive path into ustar's 100-byte name field and optional 155-byte prefix field
    private static splitUstarPath(archivePath: string): UstarPathParts {
        let result: UstarPathParts;

        if (Buffer.byteLength(archivePath, "utf8") <= 100) {
            result = {
                name: archivePath,
                prefix: "",
            };
        }
        else {
            const slashIndex: number = archivePath.lastIndexOf("/", archivePath.length - 2);
            const hasSplitPoint: boolean = slashIndex > 0;

            if (!hasSplitPoint) {
                throw new Error(`Skill archive path is too long for ustar: ${archivePath}`);
            }

            const prefix: string = archivePath.slice(0, slashIndex);
            const name: string = archivePath.slice(slashIndex + 1);
            const doesPrefixFit: boolean = Buffer.byteLength(prefix, "utf8") <= 155;
            const doesNameFit: boolean = Buffer.byteLength(name, "utf8") <= 100;
            const doesFitUstar: boolean = doesPrefixFit && doesNameFit;

            if (!doesFitUstar) {
                throw new Error(`Skill archive path exceeds ustar name/prefix limits: ${archivePath}`);
            }

            result = {
                name,
                prefix,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes a UTF-8 string into a fixed-width header slice, leaving any trailing bytes zero-padded
    private static writeAsciiField(target: Buffer, offset: number, length: number, value: string): void {
        target.write(value, offset, length, "utf8");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes a NUL-terminated zero-padded octal integer into a tar header field
    private static writeOctalField(
        target: Buffer,
        offset: number,
        fieldLength: number,
        value: number,
        digits: number,
    ): void {
        const formatted: string = `${value.toString(8).padStart(digits, "0")}\0`;
        target.write(formatted, offset, fieldLength, "ascii");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // pads file content with trailing NUL bytes to a multiple of 512 bytes
    private static padToTarBlock(content: Buffer): Buffer {
        let result: Buffer = content;
        const remainder: number = content.byteLength % TAR_BLOCK_BYTES;

        if (remainder !== 0) {
            const paddingBytes: number = TAR_BLOCK_BYTES - remainder;
            result = Buffer.concat([content, Buffer.alloc(paddingBytes, 0)]);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // packaged skills sorted by folder name, plus fast lookup by skill name
    private readonly packagedSkills: readonly PackagedSkill[];
    private readonly packagedByName: ReadonlyMap<string, PackagedSkill>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(packagedSkills: readonly PackagedSkill[]) {
        this.packagedSkills = packagedSkills;
        this.packagedByName = new Map(packagedSkills.map((item) => [item.summary.name, item]));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the summaries of every skill in the catalog
    public summaries(): SkillSummary[] {
        const result: SkillSummary[] = this.packagedSkills.map((item) => ({
            name: item.summary.name,
            description: item.summary.description,
            files: [...item.summary.files],
        }));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the Agent Skills Discovery v0.2.0 index document with artifact URLs rooted under the given well-known path
    public discoveryIndex(wellKnownPrefix: string = "/.well-known/agent-skills"): SkillDiscoveryIndexJsonType {
        const normalizedPrefix: string = wellKnownPrefix.replace(/\/+$/, "");
        const entries: SkillDiscoveryEntryJsonType[] = this.packagedSkills.map((item): SkillDiscoveryEntryJsonType => {
            const isSingleMarkdown: boolean = item.summary.files.length === 1 && item.summary.files[0] === "SKILL.md";
            let entry: SkillDiscoveryEntryJsonType;

            if (isSingleMarkdown) {
                entry = {
                    name: item.summary.name,
                    type: "skill-md",
                    description: item.summary.description,
                    url: `${normalizedPrefix}/${item.summary.name}/SKILL.md`,
                    digest: item.skillMarkdownDigest,
                };
            }
            else {
                entry = {
                    name: item.summary.name,
                    type: "archive",
                    description: item.summary.description,
                    url: `${normalizedPrefix}/${item.summary.name}.tar.gz`,
                    digest: item.archiveDigest,
                };
            }

            return entry;
        });

        return {
            $schema: SkillsArchive.DISCOVERY_SCHEMA_URL,
            skills: entries,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the per-skill .tar.gz bytes (with SKILL.md at the archive root), or null when no such skill exists
    public skillArchiveBytes(skillName: string): Buffer | null {
        const packaged: PackagedSkill | undefined = this.packagedByName.get(skillName);
        const result: Buffer | null = packaged?.archiveBytes ?? null;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the raw bytes of one file inside a skill (such as SKILL.md or references/api-and-mcp.md), or null when missing
    public skillFileBytes(skillName: string, relativePath: string): Buffer | null {
        const packaged: PackagedSkill | undefined = this.packagedByName.get(skillName);
        const result: Buffer | null = packaged?.filesByPath.get(relativePath) ?? null;

        return result;
    }
}
