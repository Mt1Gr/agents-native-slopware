import { execFileSync } from "node:child_process";
import { mkdirSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import defaults from "./keybindings.json" with { type: "json" };

const command = "pi.providers.change-model";
const [key] = defaults[command].add;
const matches = (entry) => /^(ctrl|mod)\+(l|\[keyl\])(\s|$)/i.test((entry.key ?? entry).trim());

function roam(...args) {
	return JSON.parse(execFileSync("pi-roam", [...args, "--json"], { encoding: "utf8" }));
}

function install() {
	const { config } = roam("paths");
	const file = join(config, "keybindings.json");
	const report = roam("config").files.find((item) => item.name === "keybindings.json");
	if (
		report?.layers.find((item) => item.layer === "admin")?.state !== "absent" ||
		report.problems.length ||
		report.entries?.some((entry) => entry.status === "not-applied")
	) {
		return "device policy or configuration problems; check pi-roam config";
	}
	const stat = lstatSync(file, { throwIfNoEntry: false });
	if (stat && !stat.isFile()) return `${file} is not a regular file`;
	const original = stat ? readFileSync(file, "utf8") : null;
	// Roam accepts JSONC. Never strip comments or try to repair an existing file.
	const bindings = JSON.parse(original ?? "{}");
	if (!bindings || typeof bindings !== "object" || Array.isArray(bindings)) return `invalid ${file}`;
	const target = bindings[command] ?? {};
	if (target.remove?.some(matches)) return `explicit removal in ${file}`;
	if (target.add?.includes(key)) return;
	for (const [id, binding] of Object.entries(bindings)) {
		if (binding.add?.some(matches)) return `possible conflict with ${id} in ${file}`;
	}
	bindings[command] = { ...target, add: [...(target.add ?? []), key] };
	const content = `${JSON.stringify(bindings, null, 2)}\n`;
	if (!stat) {
		mkdirSync(config, { recursive: true, mode: 0o700 });
		writeFileSync(file, content, { flag: "wx", mode: 0o600 });
	} else {
		const temp = `${file}.${process.pid}.tmp`;
		writeFileSync(temp, content, { flag: "wx", mode: stat.mode & 0o777 });
		if (readFileSync(file, "utf8") !== original) {
			unlinkSync(temp);
			return `${file} changed during installation`;
		}
		renameSync(temp, file);
	}
	console.log(`Added ${key} for Change model on the default Pi Roam server (${file}).`);
	try {
		execFileSync("pi-roam", ["config", "check"], { stdio: "ignore" });
	} catch {
		console.warn("Check the new shortcut: pi-roam config check reported problems.");
	}
}

try {
	const reason = install();
	if (reason) console.warn(`Skipped ${key}: ${reason}`);
} catch (error) {
	console.warn(
		`Skipped ${key}:`,
		error instanceof SyntaxError ? "expected plain JSON; check keybindings.json" : error.message,
	);
}
