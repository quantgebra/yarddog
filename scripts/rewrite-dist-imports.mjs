import * as fs from "node:fs";
import * as path from "node:path";

// =====================================================================================================================
// rewrites @quantgebra/yarddog-*/*.ts specifiers inside compiled dist/*.js and dist/*.d.ts files to .js, and copies
// any non-TypeScript runtime assets (such as step.sh scripts in yarddog-plugins) from src/ into dist/
function finalizeBuildOutput(sourceDirectory, distDirectory) {
    if (fs.existsSync(sourceDirectory)) {
        copyNonTypeScriptAssets(sourceDirectory, sourceDirectory, distDirectory);
    }

    rewriteDirectory(distDirectory);
}

// =====================================================================================================================
// copies non-.ts runtime assets (such as bundled shell scripts) from src/ to their matching relative path in dist/
function copyNonTypeScriptAssets(rootSourceDirectory, currentSourceDirectory, distDirectory) {
    for (const entry of fs.readdirSync(currentSourceDirectory, { withFileTypes: true })) {
        const sourcePath = path.join(currentSourceDirectory, entry.name);

        if (entry.isDirectory()) {
            copyNonTypeScriptAssets(rootSourceDirectory, sourcePath, distDirectory);
        }
        else if (!entry.name.endsWith(".ts")) {
            const relativePath = path.relative(rootSourceDirectory, sourcePath);
            const destinationPath = path.join(distDirectory, relativePath);
            fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
            fs.copyFileSync(sourcePath, destinationPath);
        }
    }
}

// =====================================================================================================================
// rewrites package-subpath .ts specifiers inside compiled dist/*.js and dist/*.d.ts files to .js
function rewriteDirectory(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            rewriteDirectory(fullPath);
        }
        else if (entry.name.endsWith(".js") || entry.name.endsWith(".d.ts")) {
            const original = fs.readFileSync(fullPath, "utf8");
            const updated = original.replace(/(@quantgebra\/yarddog-[a-z-]+\/[^"'\s]+)\.ts(["'])/g, "$1.js$2");

            if (updated !== original) {
                fs.writeFileSync(fullPath, updated, "utf8");
            }
        }
    }
}

const targetDistDirectory = path.resolve(process.argv[2] ?? "dist");
const targetSourceDirectory = path.resolve(path.dirname(targetDistDirectory), "src");
finalizeBuildOutput(targetSourceDirectory, targetDistDirectory);
