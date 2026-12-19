const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root_directory = path.join(__dirname, "..");
const directories = ["src", "tests", "scripts"];
const files = [];

function collect_javascript_files(directory) {
    const entries = fs.readdirSync(directory, {
        withFileTypes: true
    });

    for (const entry of entries) {
        const entry_path = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            collect_javascript_files(entry_path);
            continue;
        }

        if (entry.isFile() && entry.name.endsWith(".js")) {
            files.push(entry_path);
        }
    }
}

for (const directory of directories) {
    const directory_path = path.join(root_directory, directory);

    if (fs.existsSync(directory_path)) {
        collect_javascript_files(directory_path);
    }
}

let failed = 0;

for (const file of files) {
    const result = spawnSync(
        process.execPath,
        ["--check", file],
        {
            encoding: "utf8"
        }
    );

    if (result.status !== 0) {
        failed += 1;
        console.error(`\nSyntax error: ${path.relative(root_directory, file)}`);

        if (result.stdout) {
            process.stderr.write(result.stdout);
        }

        if (result.stderr) {
            process.stderr.write(result.stderr);
        }
    }
}

if (failed > 0) {
    console.error(`\nSyntax check failed for ${failed} of ${files.length} JavaScript files.`);
    process.exitCode = 1;
} else {
    console.log(`Syntax check passed for ${files.length} JavaScript files.`);
}
