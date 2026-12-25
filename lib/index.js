import z from "@deepseek-ai/schemastery";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { dshHomePath, dshPath, resolveDshHome } from "@deepseek-ai/dsh-home-paths";
import { extractTextContent } from "@deepseek-ai/dsh-llm/message";
import { ToolArgsError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
// lib/types/paths.js
/**
* Path primitives shared by the disk-guard tools and the write/delete guards:
* expansion, canonicalization, containment, project-root validation, and
* deadline-bounded size measurement. Nothing here writes except {@link ensureDir}.
* @module @deepseek-ai/dsh-disk-guard/paths
*/
/** Directory name of the project-local scratch area. */
const TMP_DIRNAME = "Temp";
/** Default draft folder, relative to the project root. */
const DEFAULT_DRAFT_DIR = path.join(TMP_DIRNAME, "draft");
const WIN$1 = process.platform === "win32";
const DARWIN$1 = process.platform === "darwin";
const CASE_INSENSITIVE = WIN$1 || DARWIN$1;
/**
* Read the errno code of a caught failure without trusting its shape.
* @param error - caught value.
* @returns the `code` field when it is a string.
*/
function errorCode(error) {
	if (typeof error !== "object" || error === null || !("code" in error)) return void 0;
	const code = error.code;
	return typeof code === "string" ? code : void 0;
}
/**
* Read one environment variable, falling back to a case-insensitive scan on Windows.
* @param name - variable name.
* @returns the value, or undefined when unset.
*/
function lookupEnv(name) {
	const direct = process.env[name];
	if (direct !== void 0) return direct;
	if (WIN$1) {
		const lower = name.toLowerCase();
		for (const key of Object.keys(process.env)) if (key.toLowerCase() === lower) return process.env[key];
	}
}
/**
* Expand `%VAR%`, `$env:VAR`, `${VAR}`, and `$VAR` references from the process environment.
* @param input - raw text.
* @returns text with every resolvable reference replaced.
*/
function expandEnv(input) {
	let out = input;
	const replaceName = (name, original) => {
		const value = lookupEnv(name);
		return value === void 0 ? original : value;
	};
	if (WIN$1) out = out.replace(/%([^%]+)%/g, (all, name) => replaceName(name, all));
	out = out.replace(/\$env:([a-z_][a-z0-9_]*)/gi, (all, name) => replaceName(name, all));
	out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name) => replaceName(name, all));
	out = out.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (all, name) => replaceName(name, all));
	return out;
}
/**
* Expand a leading `~` to the user's home directory after environment expansion.
* @param input - raw path.
* @returns the expanded path.
*/
function expandUser(input) {
	const raw = expandEnv(input.trim());
	if (raw === "") return raw;
	if (raw === "~") return os.homedir();
	if (raw.startsWith("~/") || raw.startsWith("~\\")) return path.join(os.homedir(), raw.slice(2));
	return raw;
}
/**
* Test whether a path is absolute under this platform or one of its shell dialects.
* @param target - candidate path.
* @returns whether it is absolute.
*/
function isAbsolutePath(target) {
	if (target === "") return false;
	if (path.isAbsolute(target)) return true;
	if (WIN$1 && /^[a-zA-Z]:[\\/]/.test(target)) return true;
	return target.startsWith("\\\\") || target.startsWith("//");
}
/**
* Translate a Git Bash or MSYS drive alias (`/j/...`, `/mnt/j/...`, `/cygdrive/j/...`)
* to a Windows drive path. win32 `path.resolve` would otherwise place it on the
* process's current drive. PowerShell paths are never translated.
* @param input - expanded path text.
* @param shell - shell dialect the path was written for.
* @returns the translated path.
*/
function win32DrivePath(input, shell) {
	if (!WIN$1 || shell === "powershell") return input;
	if (!input.startsWith("/") || input.startsWith("//") || input.includes("\\")) return input;
	const match = shell === "bash" ? /^\/([a-z])\/(.+)$/i.exec(path.posix.normalize(input)) : /^\/(?:mnt\/|cygdrive\/)?([a-z])\/(.+)$/i.exec(input);
	if (match === null) return input;
	const drive = match[1] ?? "";
	const rest = match[2] ?? "";
	return `${drive.toUpperCase()}:\\${rest.replace(/\//g, "\\")}`;
}
/**
* Resolve a path against an optional base, honoring the caller's shell dialect.
* @param input - raw path.
* @param base - base directory for relative paths.
* @param shell - shell dialect the path was written for.
* @returns the absolute, normalized path.
*/
function resolvePath(input, base, shell) {
	const expanded = win32DrivePath(expandUser(input), shell);
	try {
		if (base !== void 0 && expanded !== "" && !isAbsolutePath(expanded)) return path.resolve(resolvePath(base), expanded);
		return path.resolve(expanded);
	} catch {
		return path.resolve(input);
	}
}
/**
* Normalize a path into a comparison key; case-folded on Windows and macOS.
* @param target - path text.
* @returns the comparison key.
*/
function compareKey(target) {
	const normalized = path.normalize(target || "");
	return CASE_INSENSITIVE ? normalized.toLowerCase() : normalized;
}
/**
* Test whether a target path lies at or below a root directory.
* @param target - candidate path.
* @param root - directory that should contain it.
* @returns whether target is inside root.
*/
function isInside(target, root) {
	if (target === "" || root === "") return false;
	const resolvedTarget = resolvePath(target);
	const resolvedRoot = resolvePath(root);
	const rel = path.relative(resolvedRoot, resolvedTarget);
	if (rel === "") return true;
	if (path.isAbsolute(rel)) return false;
	const prefix = `..${path.sep}`;
	if (rel === ".." || rel.startsWith(prefix)) return false;
	if (CASE_INSENSITIVE) {
		const relCi = path.relative(compareKey(resolvedRoot), compareKey(resolvedTarget));
		if (relCi === "") return true;
		if (path.isAbsolute(relCi) || relCi === ".." || relCi.startsWith(prefix)) return false;
	}
	return true;
}
/**
* Resolve an existing path through its symbolic links.
* @param target - path to resolve.
* @returns the real path, or null when it does not exist.
*/
function realPath(target) {
	try {
		return fs.realpathSync(resolvePath(target));
	} catch {
		return null;
	}
}
/**
* Resolve the real location of a path that may not exist yet: the existing
* ancestor's symbolic links are followed and the missing tail is appended.
* @param target - path to resolve.
* @param options - `follow: false` keeps the last segment unresolved, so a link is judged as the link itself.
* @returns the real location.
*/
function realLocation(target, options = {}) {
	const resolved = resolvePath(target);
	if (options.follow !== false) {
		const real = realPath(resolved);
		if (real !== null) return real;
	}
	let head = path.dirname(resolved);
	let tail = path.basename(resolved);
	for (;;) {
		const real = realPath(head);
		if (real !== null) return path.join(real, tail);
		const parent = path.dirname(head);
		if (parent === head) return resolved;
		tail = path.join(path.basename(head), tail);
		head = parent;
	}
}
/**
* Canonicalize a path by walking up to the nearest existing ancestor and
* following its symbolic links, then appending the missing tail.
* @param target - path to canonicalize.
* @returns the canonical path, or `{ ok: false }` when an ancestor cannot be inspected.
*/
function canonicalPath(target) {
	let current = resolvePath(target);
	const tail = [];
	for (;;) {
		let stat;
		try {
			stat = fs.lstatSync(current);
		} catch (error) {
			const code = errorCode(error);
			if (code !== "ENOENT" && code !== "ENOTDIR") return { ok: false };
			const parent = path.dirname(current);
			if (parent === current) return { ok: false };
			tail.unshift(path.basename(current));
			current = parent;
			continue;
		}
		let real;
		try {
			real = fs.realpathSync(current);
		} catch {
			return { ok: false };
		}
		return {
			ok: true,
			path: path.resolve(real, ...tail),
			hadSymlink: stat.isSymbolicLink() || compareKey(real) !== compareKey(current)
		};
	}
}
/**
* Identify the drive of a path.
* @param target - path text.
* @returns `c:`-style drive, `unc`, `/`, or an empty string.
*/
function driveOf(target) {
	const resolved = resolvePath(target);
	const root = path.parse(resolved).root.replace(/\\/g, "/").toLowerCase();
	if (root !== "" && /^[a-z]:/.test(root)) return root.slice(0, 2);
	if (resolved.startsWith("\\\\") || resolved.startsWith("//")) return "unc";
	if (root === "/") return "/";
	return "";
}
/**
* Read the Windows system drive letter.
* @returns `c:`-style drive, or an empty string on other platforms.
*/
function systemDrive() {
	if (!WIN$1) return "";
	return `${(process.env.SystemDrive ?? "C:").replace(/[:\\]/g, "").slice(0, 1).toLowerCase()}:`;
}
/**
* Resolve the user's home directory.
* @returns the absolute home path.
*/
function homeDir() {
	return resolvePath(os.homedir());
}
/**
* Test whether a path exists, without following a final symbolic link.
* @param target - path to test.
* @returns whether it exists.
*/
function exists(target) {
	try {
		fs.lstatSync(target);
		return true;
	} catch {
		return false;
	}
}
/**
* Test whether a path is an existing directory.
* @param target - path to test.
* @returns whether it is a directory.
*/
function isDirectory(target) {
	try {
		return fs.statSync(target).isDirectory();
	} catch {
		return false;
	}
}
/**
* Create a directory and its parents.
* @param target - directory to create.
* @returns the same path.
*/
function ensureDir(target) {
	fs.mkdirSync(target, { recursive: true });
	return target;
}
/**
* Render a byte count for people.
* @param bytes - size in bytes.
* @returns a short human-readable size.
*/
function humanSize(bytes) {
	const value = bytes;
	if (!Number.isFinite(value) || value <= 0) return "0 B";
	const units = [
		"B",
		"KB",
		"MB",
		"GB",
		"TB"
	];
	let index = 0;
	let size = value;
	while (size >= 1024 && index < units.length - 1) {
		size /= 1024;
		index += 1;
	}
	const digits = size >= 100 || index === 0 ? 0 : size >= 10 ? 1 : 2;
	return `${size.toFixed(digits)} ${units[index] ?? "B"}`;
}
/**
* Recursively measure a path without following symbolic links, stopping at the
* entry ceiling or deadline and reporting `partial` when cut short.
* @param target - path to measure.
* @param options - entry ceiling and deadline in epoch milliseconds.
* @returns the measurement.
*/
async function measure(target, options = {}) {
	const maxEntries = options.maxEntries ?? 4e4;
	const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
	const result = {
		bytes: 0,
		entries: 0,
		files: 0,
		dirs: 0,
		partial: false,
		missing: false
	};
	const stack = [resolvePath(target)];
	while (stack.length > 0) {
		if (result.entries >= maxEntries || Date.now() > deadline) {
			result.partial = true;
			break;
		}
		const batch = stack.splice(-64);
		const stats = await Promise.all(batch.map(async (item) => {
			try {
				return await fs.promises.lstat(item);
			} catch {
				return null;
			}
		}));
		for (let index = 0; index < batch.length; index += 1) {
			const stat = stats[index];
			const item = batch[index];
			if (stat === null || stat === void 0 || item === void 0) {
				result.missing = true;
				continue;
			}
			if (stat.isSymbolicLink()) {
				result.entries += 1;
				continue;
			}
			if (stat.isFile()) {
				result.bytes += stat.size;
				result.files += 1;
				result.entries += 1;
				continue;
			}
			if (!stat.isDirectory()) continue;
			result.dirs += 1;
			let names;
			try {
				names = await fs.promises.readdir(item);
			} catch {
				names = [];
			}
			for (const name of names) stack.push(path.join(item, name));
		}
	}
	return result;
}
/**
* List the direct children of a directory with their sizes, largest first.
* @param dir - directory to inspect.
* @param options - deadline and entry ceiling forwarded to {@link measure}.
* @returns the children sorted by descending size.
*/
async function childSizes(dir, options = {}) {
	const resolved = resolvePath(dir);
	let names;
	try {
		names = await fs.promises.readdir(resolved);
	} catch {
		return [];
	}
	const items = [];
	for (const name of names) {
		const target = path.join(resolved, name);
		let stat;
		try {
			stat = await fs.promises.lstat(target);
		} catch {
			continue;
		}
		if (stat.isSymbolicLink()) continue;
		if (stat.isFile()) {
			items.push({
				name,
				path: target,
				bytes: stat.size,
				kind: "file",
				partial: false
			});
			continue;
		}
		if (!stat.isDirectory()) continue;
		const measured = await measure(target, options);
		items.push({
			name,
			path: target,
			bytes: measured.bytes,
			kind: "dir",
			partial: measured.partial
		});
	}
	return items.sort((a, b) => b.bytes - a.bytes);
}
/**
* The DSH home and its top-level categories: reserved, never a project root or a junk dump.
* @returns absolute reserved directories.
*/
function dshHomeRoots() {
	return [
		resolveDshHome(),
		dshHomePath("logs"),
		dshPath("config"),
		dshPath("data"),
		dshPath("state"),
		dshPath("cache"),
		dshPath("backup")
	];
}
/**
* Shared agent configuration roots: reserved for the same reason as {@link dshHomeRoots}.
* @returns absolute reserved directories.
*/
function agentConfigRoots() {
	const home = homeDir();
	return [
		path.join(home, ".pi"),
		path.join(home, ".claude"),
		path.join(home, ".agents")
	];
}
/**
* Validate a candidate project root: absolute, existing directory, not a
* filesystem root, and not the home, DSH home, or shared agent config directory.
* @param input - candidate directory.
* @returns the canonical project root or the reason it was refused.
*/
function validateProjectRoot(input) {
	const expanded = expandUser(input);
	if (!isAbsolutePath(expanded)) return {
		ok: false,
		error: "project root must be an absolute path"
	};
	const real = realPath(resolvePath(expanded));
	if (real === null) return {
		ok: false,
		error: "project root does not exist"
	};
	if (!isDirectory(real)) return {
		ok: false,
		error: "project root is not a directory"
	};
	if (compareKey(real) === compareKey(path.parse(real).root)) return {
		ok: false,
		error: "project root cannot be a filesystem root"
	};
	for (const reserved of [
		homeDir(),
		...dshHomeRoots(),
		...agentConfigRoots()
	]) if (compareKey(real) === compareKey(reserved)) return {
		ok: false,
		error: "project root cannot be the home, DSH home, or agent config directory"
	};
	return {
		ok: true,
		projectRoot: real
	};
}
/**
* Resolve the project root from an explicit override or the session workspace.
* @param options - explicit `root` argument and the session's working directory.
* @returns the validated project root or the reason it is unavailable.
*/
function resolveProjectRoot(options) {
	const candidate = options.explicit ?? options.workspace ?? void 0;
	if (candidate === void 0 || candidate === "") return {
		ok: false,
		error: "project root unavailable; pass root or run inside a session with a working directory"
	};
	return validateProjectRoot(candidate);
}
/**
* Resolve the draft folder under a project root. The configured name must stay
* inside the project: absolute paths and `..` escapes are refused.
* @param projectRoot - validated project root.
* @param name - configured relative draft folder.
* @returns the draft directory or the reason it was refused.
*/
function draftDir(projectRoot, name = DEFAULT_DRAFT_DIR) {
	const rel = name.trim() === "" ? DEFAULT_DRAFT_DIR : name.trim();
	const normalized = path.normalize(rel);
	if (path.isAbsolute(normalized) || normalized === ".." || normalized.startsWith(`..${path.sep}`)) return {
		ok: false,
		error: `draft dir must stay inside the project: ${rel}`
	};
	const target = path.join(resolvePath(projectRoot), normalized);
	if (!isInside(target, projectRoot) || isInside(projectRoot, target)) return {
		ok: false,
		error: `draft dir escapes the project: ${rel}`
	};
	return {
		ok: true,
		dir: target,
		relative: normalized
	};
}
// lib/types/config.js
/**
* Config value helpers shared by the tools and the interception pipeline.
* @module @deepseek-ai/dsh-disk-guard/config
*/
/**
* Read one Config field: a volatile reference from the Host loader, or the
* plain value a direct `ctx.plugin` call passes in tests.
* @param field - configured field.
* @param fallback - default used when the field is absent or undefined.
* @returns the current value.
*/
function readField(field, fallback) {
	if (field === void 0) return fallback;
	if (typeof field === "object" && field !== null && typeof field.get === "function") {
		const value = field.get();
		return value === void 0 ? fallback : value;
	}
	return field;
}
/**
* Resolve every Config field into plain values.
* @param config - plugin config as `apply` received it.
* @returns the resolved values.
*/
function resolveConfig(config) {
	return {
		guardWrite: readField(config.guardWrite, true),
		guardShell: readField(config.guardShell, true),
		guardDelete: readField(config.guardDelete, true),
		deleteAllowTemp: readField(config.deleteAllowTemp, true),
		deleteAllowRoots: readField(config.deleteAllowRoots, ""),
		draftDir: readField(config.draftDir, ""),
		tempDir: readField(config.tempDir, TMP_DIRNAME),
		extraAllowed: readField(config.extraAllowed, ""),
		healthEveryDays: readField(config.healthEveryDays, 30),
		healthMinMB: readField(config.healthMinMB, 100),
		trashDir: readField(config.trashDir, ""),
		trashRetentionDays: readField(config.trashRetentionDays, 30)
	};
}
/**
* Split a configured path list on newlines and semicolons.
* @param raw - configured text.
* @returns the trimmed, non-empty entries.
*/
function pathList(raw) {
	if (raw === void 0 || raw.trim() === "") return [];
	return raw.split(/[\r\n;]+/).map((item) => item.trim()).filter((item) => item !== "");
}
/**
* Clamp a configured number into range, falling back when it is not finite.
* @param raw - configured value.
* @param fallback - default used when the value is missing or invalid.
* @param min - lower bound.
* @param max - upper bound.
* @returns the bounded value.
*/
function clampNumber(raw, fallback, min, max) {
	return Math.min(max, Math.max(min, typeof raw === "number" && Number.isFinite(raw) ? raw : fallback));
}
/**
* Whether a relative directory setting is absolute or escapes the project root.
* @param configured - configured directory text.
* @returns whether the value is unusable and must fall back.
*/
function escapesProject(configured) {
	const normalized = path.normalize(configured);
	return path.isAbsolute(normalized) || normalized === ".." || normalized.startsWith(`..${path.sep}`);
}
/**
* The configured scratch directory name, relative to the project root. Empty
* selects `Temp`; an absolute path or `..` also falls back to `Temp`.
* @param configured - configured `tempDir`.
* @returns a project-relative directory name.
*/
function tempName(configured) {
	const rel = (configured ?? "").trim();
	if (rel === "") return TMP_DIRNAME;
	return escapesProject(rel) ? TMP_DIRNAME : path.normalize(rel);
}
/**
* Whether a configured `tempDir` was rejected because it is absolute or
* escapes the project root, so the default `Temp` is used instead.
* @param configured - configured `tempDir`.
* @returns whether the value fell back to the default.
*/
function tempDirFellBack(configured) {
	const rel = (configured ?? "").trim();
	return rel !== "" && escapesProject(rel);
}
/**
* The configured draft folder, relative to the project root. Empty selects
* `<tempDir>/draft`; an absolute path or `..` also falls back to that default.
* @param configured - configured `draftDir`.
* @param tempDir - resolved scratch directory name.
* @returns a project-relative directory name.
*/
function draftName(configured, tempDir = TMP_DIRNAME) {
	const fallback = path.join(tempDir, "draft");
	const rel = (configured ?? "").trim();
	if (rel === "") return fallback;
	return escapesProject(rel) ? fallback : path.normalize(rel);
}
/**
* Whether a configured `draftDir` was rejected because it is absolute or
* escapes the project root, so the default `<tempDir>/draft` is used instead.
* @param configured - configured `draftDir`.
* @returns whether the value fell back to the default.
*/
function draftDirFellBack(configured) {
	const rel = (configured ?? "").trim();
	return rel !== "" && escapesProject(rel);
}
// lib/types/guard.js
/**
* Write-path classifier: decides whether one write target belongs to the
* project or is a system / desktop / download / temporary junk location. Pure
* local reasoning; it writes nothing and reaches no network.
* @module @deepseek-ai/dsh-disk-guard/guard
*/
const NO_PROJECT_ROOT = "no project root; destination needs an explicit user request";
const NO_PROJECT_ROOT_RELATIVE = "relative path without a known project root";
const REMOTE_RELATIVE = "remote project; relative path resolves on the remote host";
const REMOTE_ABSOLUTE = "remote project; destination is not a denied junk path";
const REMOTE_BLOCKED = "remote (SSH) project: no project root check, only desktop/downloads/temp junk paths are blocked";
/**
* Resolve the DSH home directories that hold rebuildable or diagnostic data.
* @returns absolute paths of the DSH junk roots.
*/
function dshJunkRoots() {
	return [
		dshPath("cache"),
		dshPath("state"),
		dshPath("backup"),
		dshHomePath("logs")
	];
}
/**
* Resolve a list of paths, drop empties, and remove case-folded duplicates.
* @param items - candidate paths.
* @returns the unique resolved paths.
*/
function uniquePaths(items) {
	const unique = [];
	const seen = /* @__PURE__ */ new Set();
	for (const item of items) {
		if (item === null || item === void 0 || item === "") continue;
		const resolved = resolvePath(item);
		const key = compareKey(resolved);
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(resolved);
	}
	return unique;
}
/**
* Read the XDG user directory map, if the host has one.
* @param home - absolute home directory.
* @returns lowercase XDG key to absolute directory.
*/
function readXdgUserDirs(home) {
	const file = path.join(home, ".config", "user-dirs.dirs");
	const out = {};
	let text = "";
	try {
		const stat = fs.statSync(file);
		if (!stat.isFile() || stat.size > 65536) return out;
		text = fs.readFileSync(file, "utf8");
	} catch {
		return out;
	}
	for (const line of text.split(/\r?\n/)) {
		const match = /^XDG_([A-Z_]+)_DIR="?([^"]+)"?/.exec(line);
		if (match === null) continue;
		const key = (match[1] ?? "").toLowerCase();
		let value = expandEnv(match[2] ?? "");
		if (value.startsWith("$HOME")) value = home + value.slice(5);
		out[key] = value;
	}
	return out;
}
const USER_MEDIA_XDG = {
	Desktop: "desktop",
	Downloads: "download",
	Documents: "documents",
	Pictures: "pictures",
	Music: "music",
	Videos: "videos",
	Movies: "videos"
};
/**
* The user's media directories (desktop, downloads, documents, and friends).
* @param home - absolute home directory.
* @returns absolute media directories.
*/
function userMediaRoots(home) {
	const xdg = readXdgUserDirs(home);
	const roots = Object.entries(USER_MEDIA_XDG).map(([name, xdgKey]) => xdg[xdgKey] ?? path.join(home, name));
	roots.push(path.join(home, "OneDrive", "Desktop"));
	roots.push(path.join(home, "OneDrive", "Documents"));
	roots.push(path.join(home, "OneDrive", "Downloads"));
	const pub = process.env.PUBLIC;
	if (pub !== void 0 && pub !== "") {
		roots.push(path.join(pub, "Desktop"));
		roots.push(path.join(pub, "Documents"));
		roots.push(path.join(pub, "Downloads"));
	}
	return roots;
}
/**
* Windows system directories that must never receive project junk.
* @returns absolute paths; empty on other platforms.
*/
function windowsSystemRoots() {
	if (!process.platform.startsWith("win")) return [];
	const systemRoot = process.env.SystemRoot ?? process.env.windir;
	const driveRoot = process.platform === "win32" ? `${systemDrive()}\\` : "";
	const localAppData = process.env.LOCALAPPDATA;
	return [
		process.env.TEMP,
		process.env.TMP,
		process.env.TMPDIR,
		localAppData === void 0 || localAppData === "" ? void 0 : path.join(localAppData, "Temp"),
		systemRoot === void 0 ? void 0 : path.join(systemRoot, "Temp"),
		systemRoot,
		process.env.ProgramFiles,
		process.env["ProgramFiles(x86)"],
		process.env.ProgramW6432,
		process.env.ProgramData,
		driveRoot === "" ? void 0 : path.join(driveRoot, "Temp"),
		driveRoot === "" ? void 0 : path.join(driveRoot, "Windows")
	];
}
/**
* POSIX system directories that must never receive project junk.
* @returns absolute paths; empty on Windows.
*/
function posixSystemRoots() {
	if (process.platform.startsWith("win")) return [];
	return [
		"/tmp",
		"/var/tmp",
		"/var/cache",
		"/var/log",
		"/private/tmp",
		"/private/var/tmp",
		"/usr",
		"/bin",
		"/sbin",
		"/etc",
		"/opt",
		"/System",
		"/Library",
		"/Applications"
	];
}
/**
* Every directory that counts as a junk destination: media folders, system
* temp, system trees, and the DSH home's own diagnostic directories.
* @returns unique absolute junk roots.
*/
function junkRoots() {
	const home = homeDir();
	return uniquePaths([
		...userMediaRoots(home),
		os.tmpdir(),
		path.join(home, "AppData", "Local", "Temp"),
		path.join(home, "Library", "Caches"),
		path.join(home, "Library", "Logs"),
		path.join(home, ".cache"),
		process.env.XDG_CACHE_HOME,
		...dshJunkRoots(),
		...windowsSystemRoots(),
		...posixSystemRoots(),
		process.env.TEMP,
		process.env.TMP,
		process.env.TMPDIR
	]);
}
/**
* Build the canonical junk-directory list for one evaluation context.
* @param context - memoized context receiving the list.
* @returns canonical junk directories.
*/
function junkEntriesOf(context) {
	if (context.junkEntries !== void 0) return context.junkEntries;
	const entries = [];
	for (const raw of junkRoots()) {
		const info = canonicalPath(raw);
		if (info.ok) entries.push({
			raw,
			canonical: info.path
		});
	}
	context.junkEntries = entries;
	return entries;
}
/**
* Test whether a path is a filesystem root.
* @param target - path to test.
* @returns whether it is a drive or filesystem root.
*/
function isFilesystemRoot(target) {
	const resolved = resolvePath(target);
	return compareKey(resolved) === compareKey(path.parse(resolved).root);
}
/**
* Validate an extra allowed root: absolute, canonicalizable, and not inside a junk directory.
* @param input - configured root.
* @param context - evaluation context.
* @returns the resolved root, or null when it is not safe to allow.
*/
function safeAllowedRoot(input, context = {}) {
	const expanded = expandUser(input);
	if (!isAbsolutePath(expanded)) return null;
	const resolved = resolvePath(expanded);
	const info = canonicalPath(resolved);
	if (!info.ok || isFilesystemRoot(info.path)) return null;
	return junkEntriesOf(context).some((entry) => isInside(info.path, entry.canonical)) ? null : resolved;
}
/**
* Agent-owned configuration paths that only an explicit user request may target.
* @param context - memoized context receiving the list.
* @returns absolute exception directories.
*/
function allowedExceptions(context) {
	if (context.exceptionEntries !== void 0) return context.exceptionEntries;
	const home = homeDir();
	const entries = uniquePaths([
		path.join(home, ".pi", "agent"),
		path.join(home, ".claude", "skills"),
		path.join(home, ".agents", "skills"),
		dshPath("config"),
		dshHomePath("skills"),
		dshHomePath("profiles")
	]);
	context.exceptionEntries = entries;
	return entries;
}
/**
* Canonicalize a root and test whether a target lies inside it.
* @param target - canonical target path.
* @param root - root directory.
* @returns whether target is inside root.
*/
function safeRelativeTo(target, root) {
	const info = canonicalPath(root);
	return info.ok && isInside(target, info.path);
}
/**
* The project-local scratch layout under a project root.
* @param projectRoot - absolute project root.
* @param tempDir - scratch directory name relative to the root (default `Temp`).
* @returns the Temp directory and its four subdirectories.
*/
function tmpLayout(projectRoot, tempDir = TMP_DIRNAME) {
	const tmp = path.join(resolvePath(projectRoot), tempDir);
	return {
		tmp,
		tests: path.join(tmp, "tests"),
		scripts: path.join(tmp, "scripts"),
		cache: path.join(tmp, "cache"),
		out: path.join(tmp, "out")
	};
}
/**
* Environment assignments that redirect temp files and tool caches into the project Temp.
* @param options - project root and scratch directory name.
* @returns variable name to value.
*/
function envAssignments(options) {
	const layout = tmpLayout(options.projectRoot, options.tempDir);
	const ephemeral = layout.tmp;
	const cache = layout.cache;
	return {
		TMP: ephemeral,
		TEMP: ephemeral,
		TMPDIR: ephemeral,
		PYTHONDONTWRITEBYTECODE: "1",
		PYTHONPYCACHEPREFIX: path.join(ephemeral, "pycache"),
		PIP_CACHE_DIR: path.join(cache, "pip"),
		UV_CACHE_DIR: path.join(cache, "uv"),
		npm_config_cache: path.join(cache, "npm"),
		npm_config_tmp: ephemeral,
		GOCACHE: path.join(cache, "go"),
		GOTMPDIR: ephemeral,
		XDG_CACHE_HOME: cache,
		CARGO_TARGET_DIR: path.join(layout.tmp, "target"),
		HF_HOME: path.join(cache, "huggingface")
	};
}
/**
* The default env script dialect for this platform.
* @returns `powershell` on Windows, `bash` elsewhere.
*/
function defaultShell() {
	return process.platform === "win32" ? "powershell" : "bash";
}
/**
* Quote one value for bash.
* @param value - arbitrary text.
* @returns a single-quoted literal.
*/
function bashQuote(value) {
	return `'${value.replace(/'/g, "'\\''")}'`;
}
/**
* Quote one value for PowerShell.
* @param value - arbitrary text.
* @returns a single-quoted literal.
*/
function powershellQuote(value) {
	return `'${value.replace(/'/g, "''")}'`;
}
/**
* Render environment assignments as a script for one shell dialect.
* @param mapping - variable name to value; names must be identifier-like.
* @param shell - target dialect; defaults to {@link defaultShell}.
* @returns the script text.
*/
function formatEnv(mapping, shell) {
	const dialect = shell ?? defaultShell();
	const entries = Object.entries(mapping);
	for (const [key] of entries) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`invalid environment variable name: ${key}`);
	if (dialect === "json") return `${JSON.stringify(mapping, null, 2)}\n`;
	if (dialect === "powershell") return `${entries.map(([key, value]) => `$env:${key} = ${powershellQuote(value)}`).join("\n")}\n`;
	if (dialect === "cmd") {
		for (const [, value] of entries) if (/["%!\0\r\n]/.test(value)) throw new Error("cmd env assignments cannot contain double quotes, percent signs, exclamation marks, or control characters");
		return `${entries.map(([key, value]) => `set "${key}=${value}"`).join("\r\n")}\r\n`;
	}
	return `${entries.map(([key, value]) => `export ${key}=${bashQuote(value)}`).join("\n")}\n`;
}
/**
* Decide one absolute target against the root, extras, exceptions, and junk lists.
* @param target - absolute target path.
* @param root - canonical project root, or null when no root is available.
* @param extras - validated extra allowed roots.
* @param explicit - whether the user named this destination.
* @param context - evaluation context.
* @param remote - whether the write targets a remote environment.
* @returns the verdict.
*/
function judgeAbsolute(target, root, extras, explicit, context, remote) {
	const targetInfo = canonicalPath(target);
	if (!targetInfo.ok) return {
		path: target,
		projectRoot: root,
		allowed: false,
		reasons: ["path could not be safely canonicalized"]
	};
	const canonicalTarget = targetInfo.path;
	let canonicalRoot = null;
	if (root !== null) {
		const rootInfo = canonicalPath(root);
		if (!rootInfo.ok) return {
			path: target,
			projectRoot: root,
			allowed: false,
			reasons: ["project root could not be canonicalized"]
		};
		canonicalRoot = rootInfo.path;
		if (isInside(canonicalTarget, canonicalRoot)) return {
			path: target,
			projectRoot: root,
			allowed: true,
			reasons: ["inside project root"]
		};
	}
	for (const extra of extras) if (safeRelativeTo(canonicalTarget, extra)) return {
		path: target,
		projectRoot: root,
		allowed: true,
		reasons: [`inside allowed root ${extra}`]
	};
	if (allowedExceptions(context).some((exception) => safeRelativeTo(canonicalTarget, exception))) return {
		path: target,
		projectRoot: root,
		allowed: explicit,
		reasons: explicit ? ["agent-home exception"] : ["outside project root", "home-config path needs an explicit user request"]
	};
	const reasons = root === null ? [] : ["outside project root"];
	const targetDrive = driveOf(canonicalTarget);
	const rootDrive = canonicalRoot === null ? "" : driveOf(canonicalRoot);
	const osDrive = systemDrive();
	if (targetDrive !== "" && rootDrive !== "" && targetDrive !== rootDrive) {
		reasons.push(`different volume ${targetDrive} vs project ${rootDrive}`);
		if (osDrive !== "" && targetDrive === osDrive) reasons.push("system volume is blocked for project junk");
	}
	for (const entry of junkEntriesOf(context)) if (isInside(canonicalTarget, entry.canonical)) {
		reasons.push(`system/user junk path ${entry.raw}`);
		break;
	}
	const blockedByPolicy = reasons.some((reason) => reason.startsWith("system/user junk path") || reason.includes("system volume is blocked"));
	if (root === null && !blockedByPolicy) {
		if (remote) return {
			path: target,
			projectRoot: null,
			allowed: true,
			reasons: [REMOTE_ABSOLUTE, ...reasons]
		};
		return {
			path: target,
			projectRoot: null,
			allowed: explicit,
			reasons: explicit ? ["explicit destination named by the user; no project root", ...reasons] : [NO_PROJECT_ROOT, ...reasons]
		};
	}
	if (explicit && !blockedByPolicy) return {
		path: target,
		projectRoot: root,
		allowed: true,
		reasons: ["explicit destination named by the user", ...reasons]
	};
	return {
		path: target,
		projectRoot: root,
		allowed: false,
		reasons
	};
}
/**
* Classify one write destination. With a project root, relative paths resolve
* against it and everything inside it is allowed. Without a root, relative
* paths are refused; in remote mode relative paths resolve on the remote host
* and only junk destinations are refused.
* @param inputPath - raw destination.
* @param projectRoot - validated project root, or null.
* @param options - explicit flag, extra allowed roots, shell dialect, and remote mode.
* @returns the verdict.
*/
function classify(inputPath, projectRoot, options = {}) {
	const context = {};
	const extras = (options.extraRoots ?? []).map((item) => safeAllowedRoot(item, context)).filter((item) => item !== null);
	const remote = options.remote === true;
	const explicit = options.explicit === true;
	const raw = inputPath;
	const remoteRoot = typeof options.remoteRoot === "string" && options.remoteRoot.trim() !== "" ? options.remoteRoot.trim() : null;
	if (remote && remoteRoot !== null) return classifyRemote(raw, remoteRoot);
	if (projectRoot === null || projectRoot === "") {
		if (remote && !isAbsolutePath(expandUser(raw))) return {
			path: raw,
			projectRoot: null,
			allowed: true,
			reasons: [REMOTE_RELATIVE]
		};
		const target = resolvePath(raw, process.cwd(), options.shell);
		if (!isAbsolutePath(expandUser(raw))) return {
			path: target,
			projectRoot: null,
			allowed: false,
			reasons: [NO_PROJECT_ROOT_RELATIVE]
		};
		const verdict = judgeAbsolute(target, null, extras, explicit, context, remote);
		if (remote && !verdict.allowed) verdict.reasons.unshift(REMOTE_BLOCKED);
		return verdict;
	}
	const rootPolicy = validateProjectRoot(projectRoot);
	if (!rootPolicy.ok) {
		const fallbackRoot = resolvePath(projectRoot);
		return {
			path: resolvePath(raw, fallbackRoot, options.shell),
			projectRoot: fallbackRoot,
			allowed: false,
			reasons: [rootPolicy.error]
		};
	}
	const effectiveRoot = rootPolicy.projectRoot;
	return judgeAbsolute(resolvePath(raw, effectiveRoot, options.shell), effectiveRoot, extras, explicit, context, false);
}
/**
* Pick the path flavor of a remote working directory: Windows when it starts
* with a drive or a UNC prefix, POSIX otherwise.
* @param root - remote working directory.
* @returns `path.win32` or `path.posix`.
*/
function remoteStyle(root) {
	return /^[a-zA-Z]:[\\/]/.test(root) || root.startsWith("\\\\") ? path.win32 : path.posix;
}
/**
* Whether a remote path is absolute under the given flavor.
* @param value - path text.
* @param style - path flavor of the remote host.
* @returns whether it is absolute.
*/
function remoteAbsolute(value, style) {
	return style === path.win32 ? /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\") : value.startsWith("/");
}
/**
* String-level containment test for a remote path: no local filesystem access,
* because the path names a directory on another host.
* @param target - normalized remote target.
* @param root - normalized remote root.
* @param style - path flavor of the remote host.
* @returns whether target lies at or below root.
*/
function remoteInside(target, root, style) {
	const rel = style.relative(root, target);
	if (rel === "") return true;
	if (style.isAbsolute(rel)) return false;
	return rel !== ".." && !rel.startsWith(`..${style.sep}`);
}
/**
* Classify a write inside a remote environment that reported its working
* directory: paths under that directory are allowed, junk directories stay
* refused, and the rest passes because this host cannot canonicalize a remote path.
* @param raw - raw destination text.
* @param remoteRoot - remote working directory.
* @returns the verdict.
*/
function classifyRemote(raw, remoteRoot) {
	const style = remoteStyle(remoteRoot);
	const root = style.resolve(remoteRoot);
	const target = remoteAbsolute(raw, style) ? style.normalize(raw) : style.resolve(root, raw);
	if (remoteInside(target, root, style)) return {
		path: target,
		projectRoot: root,
		allowed: true,
		reasons: ["inside remote project root"]
	};
	for (const junk of remoteJunkRoots(root, style)) if (remoteInside(target, junk, style)) return {
		path: target,
		projectRoot: root,
		allowed: false,
		reasons: [`system/user junk path ${junk}`, REMOTE_BLOCKED]
	};
	return {
		path: target,
		projectRoot: root,
		allowed: true,
		reasons: [REMOTE_ABSOLUTE, "outside remote project root"]
	};
}
/**
* Junk directories of the remote host, derived from its working directory:
* the system temp and system trees, plus the user media folders of the home
* directory that contains the project. This host cannot read the remote
* platform's own directory settings, so the list is a name-based approximation.
* @param root - normalized remote working directory.
* @param style - path flavor of the remote host.
* @returns normalized remote junk roots.
*/
function remoteJunkRoots(root, style) {
	const roots = [];
	const push = (value) => {
		roots.push(style.resolve(value));
	};
	if (style === path.win32) {
		const drive = /^([a-zA-Z]:)/.exec(root)?.[1] ?? "C:";
		push(`${drive}\\Windows`);
		push(`${drive}\\Program Files`);
		push(`${drive}\\Program Files (x86)`);
		push(`${drive}\\ProgramData`);
		const home = /^([a-zA-Z]:\\Users\\[^\\]+)/.exec(root)?.[1];
		if (home !== void 0) for (const name of [
			"Desktop",
			"Downloads",
			"Documents",
			"Pictures",
			"Music",
			"Videos"
		]) push(`${home}\\${name}`);
		return roots;
	}
	push("/tmp");
	push("/var/tmp");
	push("/usr");
	push("/etc");
	push("/opt");
	push("/Applications");
	const home = /^(\/home\/[^/]+|\/Users\/[^/]+)/.exec(root)?.[1];
	if (home !== void 0) for (const name of [
		"Desktop",
		"Downloads",
		"Documents",
		"Pictures",
		"Music",
		"Videos"
	]) push(`${home}/${name}`);
	return roots;
}
// lib/types/delete.js
/**
* Recognize direct-deletion actions in shell command text. The analysis is
* static: targets it cannot resolve are reported as `unresolved` so the caller
* can decide whether to refuse the command.
* @module @deepseek-ai/dsh-disk-guard/delete
*/
const DELETE_COMMANDS = /* @__PURE__ */ new Set([
	"rm",
	"unlink",
	"rmdir",
	"rd",
	"del",
	"erase",
	"remove-item",
	"ri",
	"shred",
	"srm",
	"wipe"
]);
/** Commands that already move entries to a trash can do not count as direct deletion. */
const TRASH_COMMANDS = /* @__PURE__ */ new Set([
	"trash-put",
	"trash",
	"trash-cli",
	"recycle"
]);
/** Shells whose inline command string carries another command (`sh -c`, `cmd /c`, `pwsh -Command`). */
const SHELLS = /* @__PURE__ */ new Set([
	"sh",
	"bash",
	"zsh",
	"dash",
	"ksh",
	"fish",
	"pwsh",
	"powershell",
	"cmd"
]);
/** Interpreters whose inline program can delete files through their own APIs. */
const INTERPRETERS = /* @__PURE__ */ new Set([
	"node",
	"nodejs",
	"deno",
	"bun",
	"python",
	"python3",
	"py",
	"perl",
	"ruby"
]);
/** Flags that hand an interpreter an inline program. */
const INLINE_FLAGS = /* @__PURE__ */ new Set([
	"-e",
	"--eval",
	"-c",
	"eval",
	"--print",
	"-p"
]);
/** Deleting APIs of the supported interpreters; a match makes an inline program a deletion. */
const DELETE_APIS = new RegExp([
	"\\b(?:fs\\.(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)",
	"|fs\\.promises\\.(?:rm|unlink|rmdir)",
	"|rimraf(?:\\.sync)?",
	"|os\\.(?:remove|unlink|rmdir)",
	"|shutil\\.rmtree",
	"|FileUtils\\.rm_rf",
	"|File\\.delete",
	"|Dir\\.rmdir",
	"|FileUtils\\.rm)\\b",
	"|\\.unlink\\s*\\(",
	"|\\.rmdir\\s*\\("
].join(""), "i");
const RECURSIVE_FLAGS = /* @__PURE__ */ new Set([
	"-r",
	"-rf",
	"-fr",
	"-recursive",
	"-recurse",
	"-R",
	"/s",
	"-Rf"
]);
/** Segment separators between commands: `&&`, `||`, `;`, `|`, and newlines. */
const SEPARATORS = /&&|\|\||[;|\r\n]/;
/**
* Quoting forms where bash and PowerShell disagree about which quote counts:
* escaped quotes, backticks, nested quotes inside `$( … )` or `${ … }`,
* heredocs and here-strings, and PowerShell's curly quotes.
*/
const AMBIGUOUS_QUOTING = /\\["']|`|\$\(|\$\{[^}]*["']|<<|@["']|[\u2018-\u201f]/;
/**
* Split command text into segments. Quoted separators only stay inside the
* quote when quoting is unambiguous; ambiguous forms fall back to splitting on
* every separator, which over-reports rather than swallowing a deletion.
* @param text - command text.
* @returns the command segments.
*/
function splitSegments(text) {
	if (AMBIGUOUS_QUOTING.test(text)) return text.split(SEPARATORS);
	const segments = [];
	let current = "";
	let quote = null;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index] ?? "";
		if (quote !== null) {
			current += char;
			if (char === quote) quote = null;
			continue;
		}
		if (char === "#") return text.split(SEPARATORS);
		if (char === "\"" || char === "'") {
			quote = char;
			current += char;
			continue;
		}
		if ((char === "&" || char === "|") && text[index + 1] === char) {
			segments.push(current);
			current = "";
			index += 1;
			continue;
		}
		if (char === ";" || char === "|" || char === "\n" || char === "\r") {
			segments.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	if (quote !== null) return text.split(SEPARATORS);
	segments.push(current);
	return segments;
}
/**
* Split one command segment into words, dropping the quote characters.
* @param segment - command segment.
* @returns the words.
*/
function tokenize(segment) {
	const tokens = [];
	let current = "";
	let quote = null;
	let started = false;
	for (let index = 0; index < segment.length; index += 1) {
		const char = segment[index] ?? "";
		if (quote !== null) {
			if (char === quote) {
				quote = null;
				continue;
			}
			if (char === "\\" && quote === "\"" && index + 1 < segment.length) {
				current += segment[index + 1] ?? "";
				index += 1;
				continue;
			}
			current += char;
			continue;
		}
		if (char === "\"" || char === "'") {
			quote = char;
			started = true;
			continue;
		}
		if (/\s/.test(char)) {
			if (started || current !== "") {
				tokens.push(current);
				current = "";
				started = false;
			}
			continue;
		}
		current += char;
		started = true;
	}
	if (started || current !== "") tokens.push(current);
	return tokens.filter((token) => token !== "");
}
/**
* Test whether a token looks like a flag (`-r`, `--force`, `/s`).
* @param token - one word.
* @returns whether it is a flag.
*/
function isFlag(token) {
	if (token === "") return false;
	if (token.startsWith("-") && token !== "-") return true;
	return /^\/[A-Za-z]+$/.test(token);
}
/**
* Lowercased base name of a command token, with either slash direction accepted.
* @param token - command word.
* @returns the base name.
*/
function baseName(token) {
	const parts = token.replace(/\\/g, "/").split("/");
	return (parts[parts.length - 1] ?? "").toLowerCase();
}
/**
* Collect non-flag arguments, splitting comma- and semicolon-separated lists.
* @param tokens - argument words.
* @returns the positional targets.
*/
function collectTargets(tokens) {
	const targets = [];
	for (const token of tokens) {
		if (isFlag(token)) continue;
		for (const part of token.split(/[,;]/)) {
			const value = part.trim();
			if (value !== "") targets.push(value);
		}
	}
	return targets;
}
/**
* Test whether a target contains patterns or variables that cannot be resolved statically.
* @param target - one target word.
* @returns whether it is unresolvable.
*/
function looksUnresolvable(target) {
	if (target === "") return true;
	if (/[$%]/.test(target)) return true;
	return /[*?]/.test(target);
}
/**
* Read the inline command string of a shell invocation (`sh -c "…"`,
* `cmd /c "…"`, `pwsh -Command "…"`).
* @param name - lowercased shell command name.
* @param args - words after the shell name.
* @returns the inline command text, or null when the shell runs a script file.
*/
function shellInlineCommand(name, args) {
	const flags = name === "cmd" ? /* @__PURE__ */ new Set(["/c", "/k"]) : /* @__PURE__ */ new Set([
		"-c",
		"-command",
		"--command",
		"-encodedcommand"
	]);
	for (let index = 0; index < args.length; index += 1) {
		const lower = (args[index] ?? "").toLowerCase();
		if (!flags.has(lower)) continue;
		const value = args[index + 1];
		return value === void 0 || value.trim() === "" ? null : value;
	}
	return null;
}
/**
* Drop the flags of an `xargs` invocation and return the command words after them.
* @param args - words after `xargs`.
* @returns the wrapped command words.
*/
function xargsCommand(args) {
	const valueFlags = /* @__PURE__ */ new Set([
		"-i",
		"-l",
		"-n",
		"-p",
		"-s",
		"-d",
		"-e",
		"-a"
	]);
	let index = 0;
	while (index < args.length) {
		const word = args[index] ?? "";
		if (!isFlag(word)) break;
		index += 1;
		if (valueFlags.has(word.toLowerCase()) && index < args.length) index += 1;
	}
	return args.slice(index);
}
/**
* Read the inline program of an interpreter invocation (`node -e "…"`,
* `python -c "…"`, `deno eval "…"`).
* @param args - words after the interpreter name.
* @returns the program text, or null when the interpreter runs a script file.
*/
function interpreterInlineProgram(args) {
	for (let index = 0; index < args.length; index += 1) {
		const lower = (args[index] ?? "").toLowerCase();
		if (!INLINE_FLAGS.has(lower)) continue;
		if (lower === "eval") {
			const value = args[index + 1];
			return value === void 0 || value.trim() === "" ? null : value;
		}
		const value = args[index + 1];
		return value === void 0 || value.trim() === "" ? null : value;
	}
	return null;
}
/**
* Analyze one tokenized segment for a deletion action.
* @param tokens - words of the segment.
* @returns every deletion action the segment contains; empty when it deletes nothing.
*/
function analyzeSegment(tokens) {
	if (tokens.length === 0) return [];
	let index = 0;
	while (index < tokens.length) {
		const token = tokens[index] ?? "";
		if (token === "sudo" || token === "doas" || token === "command" || token === "time") {
			index += 1;
			while (index < tokens.length && isFlag(tokens[index] ?? "")) index += 1;
			continue;
		}
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
			index += 1;
			continue;
		}
		break;
	}
	const rest = tokens.slice(index);
	const head = rest[0];
	if (head === void 0) return [];
	const name = baseName(head).replace(/\.exe$/, "");
	if (TRASH_COMMANDS.has(name)) return [{
		kind: "trash",
		targets: [],
		recursive: false
	}];
	if (SHELLS.has(name)) {
		const inner = shellInlineCommand(name, rest.slice(1));
		if (inner === null) return [{
			kind: "other",
			targets: [],
			recursive: false
		}];
		return findDeletes(inner).map((action) => ({
			kind: action.kind,
			targets: action.targets,
			recursive: action.recursive,
			unresolved: action.unresolved
		}));
	}
	if (name === "xargs") return analyzeSegment(xargsCommand(rest.slice(1))).filter((item) => item.kind !== "other" && item.kind !== "trash").map((item) => ({
		...item,
		unresolved: [...item.unresolved ?? [], "<stdin>"]
	}));
	if (INTERPRETERS.has(name)) {
		const program = interpreterInlineProgram(rest.slice(1));
		if (program === null || !DELETE_APIS.test(program)) return [{
			kind: "other",
			targets: [],
			recursive: false
		}];
		return [{
			kind: `${name}-inline`,
			targets: [],
			recursive: true,
			unresolved: ["<inline program>"]
		}];
	}
	if (name === "git" && (rest[1] ?? "").toLowerCase() === "clean") {
		if (!rest.slice(2).filter((token) => isFlag(token)).some((flag) => /^-.*f/i.test(flag))) return [{
			kind: "other",
			targets: [],
			recursive: false
		}];
		return [{
			kind: "git-clean",
			targets: ["."],
			recursive: true
		}];
	}
	if (name === "find") {
		const deleteFlag = rest.includes("-delete");
		const execIndex = rest.findIndex((token) => token === "-exec" || token === "-execdir" || token === "-ok");
		let execDeletes = false;
		if (execIndex !== -1) execDeletes = analyzeSegment(rest.slice(execIndex + 1).filter((token) => token !== "{}" && token !== "+" && token !== ";")).some((item) => item.kind !== "other" && item.kind !== "trash");
		if (!deleteFlag && !execDeletes) return [{
			kind: "other",
			targets: [],
			recursive: false
		}];
		const roots = [];
		for (const token of rest.slice(1)) {
			if (token.startsWith("-") || token === "(" || token === "!" || token === ")") break;
			roots.push(token);
		}
		return [{
			kind: deleteFlag ? "find-delete" : "find-exec",
			targets: roots.length > 0 ? roots : ["."],
			recursive: true
		}];
	}
	if (!DELETE_COMMANDS.has(name)) return [{
		kind: "other",
		targets: [],
		recursive: false
	}];
	const args = rest.slice(1);
	const targets = collectTargets(args);
	const recursive = args.filter((token) => isFlag(token)).some((flag) => RECURSIVE_FLAGS.has(flag) || /^-[a-z]*r[a-z]*$/i.test(flag));
	return [{
		kind: name === "remove-item" || name === "ri" ? "remove-item" : name,
		targets,
		recursive,
		unresolved: targets.filter((target) => looksUnresolvable(target))
	}];
}
/**
* Parse every direct-deletion action in a command.
* @param command - shell command text.
* @returns the deletion actions, each with its originating segment.
*/
function findDeletes(command) {
	const text = command;
	if (text.trim() === "") return [];
	const out = [];
	for (const segment of splitSegments(text)) {
		if (segment.trim() === "") continue;
		for (const analyzed of analyzeSegment(tokenize(segment))) {
			if (analyzed.kind === "other" || analyzed.kind === "trash") continue;
			out.push({
				kind: analyzed.kind,
				targets: analyzed.targets,
				recursive: analyzed.recursive,
				unresolved: analyzed.unresolved ?? [],
				text: segment.trim()
			});
		}
	}
	return out;
}
// lib/types/shell-targets.js
/**
* Extract write targets from file-tool arguments and from shell command text:
* redirections, `tee`, downloaders, copy/move destinations, and the creators
* that write into a named path.
* @module @deepseek-ai/dsh-disk-guard/shell-targets
*/
const ESCAPABLE_OUTSIDE = /* @__PURE__ */ new Set([
	" ",
	"	",
	"\"",
	"'",
	";",
	"&",
	"|",
	">",
	"<",
	"(",
	")"
]);
const WRAPPER_COMMANDS = /* @__PURE__ */ new Set([
	"sudo",
	"env",
	"command",
	"nohup",
	"time"
]);
const WRAPPER_VALUE_FLAGS = /* @__PURE__ */ new Set([
	"-u",
	"-g",
	"-C",
	"--chdir",
	"-h",
	"-p",
	"-S"
]);
const COPY_MOVE_COMMANDS = /* @__PURE__ */ new Set([
	"cp",
	"mv",
	"copy",
	"move",
	"copy-item",
	"move-item",
	"ln",
	"install"
]);
const CREATE_COMMANDS = /* @__PURE__ */ new Set(["touch", "mkdir"]);
const PS_WRITE_COMMANDS = /* @__PURE__ */ new Set([
	"new-item",
	"out-file",
	"set-content",
	"add-content"
]);
const SHELL_COMMANDS = /* @__PURE__ */ new Set([
	"sh",
	"bash",
	"zsh",
	"dash",
	"ksh",
	"fish",
	"pwsh",
	"powershell",
	"cmd"
]);
const PS_TEE_COMMANDS = /* @__PURE__ */ new Set(["tee-object"]);
const NULL_SINKS = /* @__PURE__ */ new Set([
	"/dev/null",
	"/dev/stdout",
	"/dev/stderr",
	"/dev/tty",
	"nul",
	"$null",
	"con",
	"con:",
	"nul:"
]);
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+?)\s*$/gm;
const PATCH_MOVE = /^\*\*\* Move to: (.+?)\s*$/gm;
const PATH_KEYS = /* @__PURE__ */ new Set([
	"path",
	"file_path",
	"filepath",
	"filename"
]);
/**
* Strip one pair of matching surrounding quotes and trim.
* @param raw - raw token text.
* @returns the cleaned token.
*/
function cleanToken(raw) {
	let text = raw.trim();
	if (text.length > 1) {
		const first = text[0] ?? "";
		if ((first === "\"" || first === "'" || first === "`") && text.endsWith(first)) text = text.slice(1, -1);
	}
	return text.trim();
}
/**
* Test whether a token names a filesystem destination rather than a URL,
* variable, or bare word.
* @param token - cleaned token.
* @returns whether it looks like a path.
*/
function looksLikePath(token) {
	if (token === "") return false;
	const expanded = expandUser(token);
	if (expanded === "") return false;
	if (expanded.startsWith("$") || expanded.startsWith("%") || expanded.includes("*") || expanded.includes("?")) return false;
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(expanded)) return false;
	return expanded.includes("/") || expanded.includes("\\") || /^[a-zA-Z]:/.test(expanded) || expanded.startsWith("~");
}
/**
* Split command text into segments of tokens, keeping quote state and
* redirection operators apart from words.
* @param command - shell command text.
* @returns token lists in command order.
*/
function parseShellSegments(command) {
	const segments = [];
	let tokens = [];
	let current = "";
	let hasToken = false;
	let quoted = false;
	let quote = "";
	const flushToken = () => {
		if (!hasToken) return;
		tokens.push({
			type: "word",
			value: current,
			quoted
		});
		current = "";
		hasToken = false;
		quoted = false;
	};
	const flushSegment = () => {
		flushToken();
		if (tokens.length > 0) {
			segments.push(tokens);
			tokens = [];
		}
	};
	for (let i = 0; i < command.length; i += 1) {
		const ch = command[i] ?? "";
		if (quote !== "") {
			if (ch === "\\" && quote === "\"" && i + 1 < command.length) {
				const next = command[i + 1] ?? "";
				if (next === "\"" || next === "\\") {
					current += next;
					i += 1;
					continue;
				}
			}
			if (ch === quote) {
				quote = "";
				continue;
			}
			current += ch;
			continue;
		}
		if (ch === "\"" || ch === "'") {
			quote = ch;
			hasToken = true;
			quoted = true;
			continue;
		}
		if (ch === "\\" && i + 1 < command.length && ESCAPABLE_OUTSIDE.has(command[i + 1] ?? "")) {
			current += command[i + 1] ?? "";
			i += 1;
			hasToken = true;
			continue;
		}
		if (ch === "\n" || ch === "\r" || ch === ";") {
			flushSegment();
			continue;
		}
		if (ch === "|" || ch === "&") {
			const next = command[i + 1];
			if (ch === "&" && next === ">") {
				flushToken();
				if (command[i + 2] === ">") {
					tokens.push({
						type: "redir",
						value: "&>>"
					});
					i += 2;
				} else {
					tokens.push({
						type: "redir",
						value: "&>"
					});
					i += 1;
				}
				continue;
			}
			if (next === ch) i += 1;
			flushSegment();
			continue;
		}
		if (ch === "(" || ch === ")") {
			flushSegment();
			continue;
		}
		if (ch === ">") {
			if (hasToken && !quoted && /^\d+$/.test(current)) {
				current = "";
				hasToken = false;
			} else flushToken();
			const next = command[i + 1];
			if (next === "&") {
				tokens.push({
					type: "fdredir",
					value: ">&"
				});
				i += 1;
			} else if (next === ">" || next === "|") {
				tokens.push({
					type: "redir",
					value: `>${next}`
				});
				i += 1;
			} else tokens.push({
				type: "redir",
				value: ">"
			});
			continue;
		}
		if (/\s/.test(ch)) {
			flushToken();
			continue;
		}
		current += ch;
		hasToken = true;
	}
	flushSegment();
	return segments;
}
/**
* Lowercased command name without directory, extension, or case.
* @param word - command word.
* @returns the base name.
*/
function commandBaseName(word) {
	return (word.replace(/\\/g, "/").split("/").pop() ?? "").replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
}
/**
* Read the inline command string of a shell invocation (`sh -c "…"`,
* `cmd /c "…"`, `pwsh -Command "…"`).
* @param cmd - lowercased shell command name.
* @param args - words after the shell name.
* @returns the inline command text, or null when the shell runs a script file.
*/
function inlineShellCommand(cmd, args) {
	const flags = cmd === "cmd" ? /* @__PURE__ */ new Set(["/c", "/k"]) : /* @__PURE__ */ new Set([
		"-c",
		"-command",
		"--command"
	]);
	for (let index = 0; index < args.length; index += 1) {
		const word = args[index]?.value ?? "";
		if (!flags.has(word.toLowerCase())) continue;
		const value = args[index + 1]?.value ?? "";
		return value.trim() === "" ? null : value;
	}
	return null;
}
/**
* Drop leading wrappers (`sudo`, `env`, `nohup`, …) and variable assignments.
* @param words - word tokens of a segment.
* @returns the command words.
*/
function stripCommandLead(words) {
	let i = 0;
	while (i < words.length) {
		const word = words[i];
		if (word === void 0) break;
		if (!word.quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word.value)) {
			i += 1;
			continue;
		}
		const base = commandBaseName(word.value);
		if (!WRAPPER_COMMANDS.has(base)) break;
		i += 1;
		while (i < words.length) {
			const flag = words[i];
			if (flag === void 0 || !flag.value.startsWith("-")) break;
			i += 1;
			if (WRAPPER_VALUE_FLAGS.has(flag.value) && i < words.length) i += 1;
		}
	}
	return words.slice(i);
}
/**
* Collect positional arguments, skipping flags (and the values of value flags).
* @param args - argument tokens.
* @param valueFlags - flags that consume the following token as their value.
* @returns the positional values.
*/
function collectPositional(args, valueFlags) {
	const out = [];
	let afterDoubleDash = false;
	for (let i = 0; i < args.length; i += 1) {
		const current = args[i];
		if (current === void 0) continue;
		const val = current.value;
		if (!afterDoubleDash && val === "--") {
			afterDoubleDash = true;
			continue;
		}
		if (!afterDoubleDash && val.startsWith("-") && val.length > 1) {
			if (valueFlags.has(val) || valueFlags.has(val.toLowerCase())) i += 1;
			continue;
		}
		out.push(val);
	}
	return out;
}
/**
* Extract every filesystem target a shell command is clearly writing to.
* @param command - shell command text.
* @returns the destination tokens in command order.
*/
function shellTargets(command) {
	if (command.trim() === "") return [];
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	const push = (raw) => {
		const token = cleanToken(raw);
		if (!looksLikePath(token)) return;
		const key = token.toLowerCase();
		if (NULL_SINKS.has(key) || seen.has(key)) return;
		seen.add(key);
		out.push(token);
	};
	for (const segment of parseShellSegments(command)) {
		const words = [];
		for (let i = 0; i < segment.length; i += 1) {
			const tok = segment[i];
			if (tok === void 0) continue;
			if (tok.type === "redir") {
				const next = segment[i + 1];
				if (next !== void 0 && next.type === "word") {
					push(next.value);
					i += 1;
				}
				continue;
			}
			if (tok.type === "fdredir") {
				const next = segment[i + 1];
				if (next !== void 0 && next.type === "word") i += 1;
				continue;
			}
			words.push(tok);
		}
		const cmdWords = stripCommandLead(words);
		const head = cmdWords[0];
		if (head === void 0) continue;
		const cmd = commandBaseName(head.value);
		const args = cmdWords.slice(1);
		if (cmd === "tee") {
			for (const target of collectPositional(args, /* @__PURE__ */ new Set())) push(target);
			continue;
		}
		if (SHELL_COMMANDS.has(cmd)) {
			const inner = inlineShellCommand(cmd, args);
			if (inner !== null) for (const target of shellTargets(inner)) push(target);
			continue;
		}
		if (PS_TEE_COMMANDS.has(cmd)) {
			let explicit = false;
			for (let i = 0; i < args.length; i += 1) {
				const lower = (args[i]?.value ?? "").toLowerCase();
				if ((lower === "-filepath" || lower === "-path" || lower === "-literalpath") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
					explicit = true;
				}
			}
			if (!explicit) {
				const first = collectPositional(args, /* @__PURE__ */ new Set(["-inputobject", "-encoding"]))[0];
				if (first !== void 0) push(first);
			}
			continue;
		}
		if (cmd === "unzip") {
			for (let i = 0; i < args.length; i += 1) if (args[i]?.value === "-d" && args[i + 1] !== void 0) {
				i += 1;
				push(args[i]?.value ?? "");
			}
			continue;
		}
		if (cmd === "tar") {
			for (let i = 0; i < args.length; i += 1) {
				const val = args[i]?.value ?? "";
				if ((val === "-C" || val === "--directory") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
				} else if (val.startsWith("--directory=")) push(val.slice(12));
			}
			continue;
		}
		if (cmd === "git") {
			if ((args[0]?.value ?? "").toLowerCase() === "clone") {
				const dest = collectPositional(args.slice(1), /* @__PURE__ */ new Set([
					"-b",
					"--branch",
					"--depth",
					"--origin",
					"-o",
					"--config",
					"-c",
					"--reference",
					"--separate-git-dir",
					"--filter",
					"--template",
					"-j",
					"--jobs"
				]))[1];
				if (dest !== void 0) push(dest);
			}
			continue;
		}
		if (cmd === "robocopy" || cmd === "xcopy") {
			const dest = args.map((item) => item.value).filter((value) => !value.startsWith("/") && !value.startsWith("-"))[1];
			if (dest !== void 0) push(dest);
			continue;
		}
		if (cmd === "curl") {
			for (let i = 0; i < args.length; i += 1) {
				const val = args[i]?.value ?? "";
				if ((val === "-o" || val === "--output") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
				} else if (val.startsWith("--output=")) push(val.slice(9));
				else if (val.startsWith("-o") && val.length > 2) push(val.slice(2));
			}
			continue;
		}
		if (cmd === "wget") {
			for (let i = 0; i < args.length; i += 1) {
				const val = args[i]?.value ?? "";
				if ((val === "-O" || val === "--output-document" || val === "-P" || val === "--directory-prefix") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
				} else if (val.startsWith("--output-document=")) push(val.slice(18));
				else if (val.startsWith("--directory-prefix=")) push(val.slice(19));
			}
			continue;
		}
		if (cmd === "xh" || cmd === "aria2c" || cmd === "iwr" || cmd === "invoke-webrequest") {
			for (let i = 0; i < args.length; i += 1) {
				const val = args[i]?.value ?? "";
				const lower = val.toLowerCase();
				if ((lower === "-o" || lower === "--output" || lower === "-outfile" || lower === "-d" || lower === "--dir") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
				} else if (lower.startsWith("--output=")) push(val.slice(9));
				else if (lower.startsWith("--dir=")) push(val.slice(6));
			}
			continue;
		}
		if (CREATE_COMMANDS.has(cmd)) {
			const valueFlags = cmd === "mkdir" ? /* @__PURE__ */ new Set([
				"-m",
				"--mode",
				"-Z",
				"--context"
			]) : /* @__PURE__ */ new Set([
				"-d",
				"--date",
				"-r",
				"--reference",
				"-t"
			]);
			for (const target of collectPositional(args, valueFlags)) push(target);
			continue;
		}
		if (PS_WRITE_COMMANDS.has(cmd)) {
			let explicitPath = false;
			const valueFlags = /* @__PURE__ */ new Set([
				"-encoding",
				"-value",
				"-itemtype",
				"-type",
				"-width",
				"-stream",
				"-delimiter"
			]);
			for (let i = 0; i < args.length; i += 1) {
				const lower = (args[i]?.value ?? "").toLowerCase();
				if ((lower === "-filepath" || lower === "-path" || lower === "-literalpath") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
					explicitPath = true;
				}
			}
			if (!explicitPath) {
				const first = collectPositional(args, valueFlags)[0];
				if (first !== void 0) push(first);
			}
			continue;
		}
		if (COPY_MOVE_COMMANDS.has(cmd)) {
			let explicitDest = false;
			const valueFlags = /* @__PURE__ */ new Set([
				"-S",
				"--suffix",
				"-m",
				"--mode",
				"-o",
				"--owner",
				"-g",
				"--group",
				"-t",
				"--target-directory",
				"-destination"
			]);
			for (let i = 0; i < args.length; i += 1) {
				const val = args[i]?.value ?? "";
				const lower = val.toLowerCase();
				if ((val === "-t" || val === "--target-directory" || lower === "-destination") && args[i + 1] !== void 0) {
					i += 1;
					push(args[i]?.value ?? "");
					explicitDest = true;
				} else if (val.startsWith("--target-directory=")) {
					push(val.slice(19));
					explicitDest = true;
				}
			}
			if (!explicitDest) {
				const positional = collectPositional(args, valueFlags);
				const last = positional[positional.length - 1];
				if (positional.length >= 2 && last !== void 0) push(last);
			}
		}
	}
	return out;
}
/**
* Collect path-looking targets from `*** Add|Update|Delete File:` and `*** Move to:` lines.
* @param text - patch text.
* @param push - collector receiving each target.
*/
function patchTargets(text, push) {
	for (const pattern of [PATCH_FILE, PATCH_MOVE]) {
		pattern.lastIndex = 0;
		let match = pattern.exec(text);
		while (match !== null) {
			const value = match[1];
			if (value !== void 0) push(cleanToken(value));
			match = pattern.exec(text);
		}
	}
}
/**
* Collect every target path a file tool call writes to.
* `apply_patch` yields the files named in its patch text; other tools yield
* `path`-like arguments and item paths inside `edits` or `files` arrays.
* @param toolName - tool name.
* @param input - tool arguments.
* @returns the unique targets in argument order.
*/
function fileToolTargets(toolName, input) {
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	const push = (value) => {
		if (typeof value !== "string") return;
		const text = cleanToken(value);
		if (text === "" || seen.has(text)) return;
		seen.add(text);
		out.push(text);
	};
	if (toolName === "apply_patch") {
		for (const value of Object.values(input)) if (typeof value === "string" && value.includes("*** ")) patchTargets(value, push);
	}
	for (const [key, value] of Object.entries(input)) {
		const lower = key.toLowerCase();
		if (PATH_KEYS.has(lower) && typeof value === "string") push(value);
		if ((lower === "edits" || lower === "files") && Array.isArray(value)) {
			for (const item of value) if (typeof item === "object" && item !== null && "path" in item) {
				const itemPath = item.path;
				if (typeof itemPath === "string") push(itemPath);
			}
		}
	}
	return out;
}
// lib/types/intercept.js
/**
* The merged `tools/pre-execute` policy: refuse direct deletions outside the
* allowed roots, and refuse file writes or shell write targets that land in a
* junk directory instead of the project Temp. Also remembers each session's
* latest user message so an explicitly named path can be allowed.
* @module @deepseek-ai/dsh-disk-guard/intercept
*/
const SHELL_TOOLS = /* @__PURE__ */ new Set(["bash", "pwsh"]);
const PROMPT_LIMIT = 65536;
const PROMPT_SESSIONS = 200;
/**
* Narrow an unknown tool argument value to a plain record.
* @param value - tool arguments.
* @returns the record, or an empty one.
*/
function asRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
/**
* Read the first non-empty string field of a shell tool's arguments.
* @param input - tool arguments.
* @returns the command text, or an empty string.
*/
function shellCommand(input) {
	for (const key of [
		"command",
		"cmd",
		"script"
	]) {
		const value = input[key];
		if (typeof value === "string" && value.trim() !== "") return value;
	}
	return "";
}
/**
* Read a string argument.
* @param input - tool arguments.
* @param key - property name.
* @returns the trimmed string, or an empty string.
*/
function stringAt(input, key) {
	const value = input[key];
	return typeof value === "string" ? value.trim() : "";
}
/**
* Roots where a direct deletion is allowed: the project Temp and draft folder
* (while `deleteAllowTemp` is on) plus configured `deleteAllowRoots`.
* @param config - plugin config.
* @param projectRoot - session project root, or null.
* @returns absolute allowed roots.
*/
function directDeleteRoots(config, projectRoot) {
	const roots = [];
	if (config.deleteAllowTemp && projectRoot !== null) {
		const realProject = realLocation(projectRoot);
		const temp = tempName(config.tempDir);
		const draft = draftDir(projectRoot, draftName(config.draftDir, temp));
		const candidates = [path.join(resolvePath(projectRoot), temp), draft.ok ? draft.dir : null];
		for (const candidate of candidates) if (candidate !== null && isInside(realLocation(candidate), realProject)) roots.push(candidate);
	}
	for (const item of pathList(config.deleteAllowRoots)) roots.push(resolvePath(item));
	return roots;
}
/**
* Judge one deletion action against the allowed roots.
* @param projectRoot - session project root, or null.
* @param deletion - parsed deletion action.
* @param config - plugin config.
* @returns the offending targets, or null when every target is allowed.
*/
function classifyDelete(projectRoot, deletion, config) {
	const allowed = directDeleteRoots(config, projectRoot).map((root) => realLocation(root));
	const base = projectRoot ?? process.cwd();
	const targets = deletion.targets.length > 0 ? deletion.targets : deletion.unresolved.length > 0 ? [] : ["."];
	const unresolved = [...deletion.unresolved];
	const outside = [];
	for (const target of targets) {
		if (/[$%*?]/.test(target)) {
			unresolved.push(target);
			continue;
		}
		const resolved = path.isAbsolute(target) ? resolvePath(target) : resolvePath(target, base);
		const real = realLocation(resolved, { follow: false });
		if (allowed.some((root) => isInside(real, root))) continue;
		outside.push(resolved);
	}
	if (unresolved.length === 0 && outside.length === 0) return null;
	return {
		outside,
		unresolved
	};
}
/**
* The model-facing refusal for a direct-deletion command.
* @param projectRoot - session project root, or null.
* @param deletion - parsed deletion action.
* @param verdict - offending targets.
* @param config - plugin config.
* @returns the refusal text.
*/
function deleteReason(projectRoot, deletion, verdict, config) {
	const temp = tempName(config.tempDir);
	const draft = projectRoot === null ? null : draftDir(projectRoot, draftName(config.draftDir, temp));
	const draftPath = draft?.ok ? draft.dir : `<project>/${temp}/draft`;
	const where = verdict.outside.length > 0 ? verdict.outside.map((item) => path.basename(item) || item).join("、") : verdict.unresolved.join("、");
	return [
		`C盘瘦身：拒绝直接删除（${deletion.kind}${deletion.recursive ? " 递归" : ""} → ${where}）。`,
		"删除一律先进回收站。改用 trash 工具（paths 传目标路径），误删可还原。",
		`只有草稿夹 ${draftPath} 里的过程文件可以直接清空；真要直接删，请让用户把路径加进设置 deleteAllowRoots，或由用户关掉 guardDelete。`,
		"如果这条命令其实只是在搜索 rm、unlink 这些字样，并不删除，把搜索模式用单引号包起来，或拆成多次 grep。"
	].join("");
}
/**
* The model-facing refusal for one write-guard verdict.
* @param result - classification verdict.
* @param label - what was being written.
* @param remote - whether the call targets a remote environment.
* @param tempDir - scratch directory name relative to the project root.
* @returns the refusal text.
*/
function writeDenyReason(result, label, remote, configuredTemp) {
	const tempDir = tempName(configuredTemp);
	const layout = result.projectRoot === null ? null : tmpLayout(result.projectRoot, tempDir);
	const where = layout === null ? `<project>/${tempDir}/` : `${layout.tmp}/{tests,scripts,cache,out}`;
	const reasons = result.reasons.length > 0 ? result.reasons.join("；") : "outside project root";
	const advice = layout !== null ? `改写到 ${where} 后重试；一次性文件用完即可删除，正式产物留在项目树里。` : remote ? `这是远端环境，只拦桌面、下载、系统临时目录这类垃圾目录。换一个不在这些目录里的落点（例如项目里的 ${tempDir}/），不要原样重试。` : "没有可核实的项目根：先进入一个会话工作目录，或请用户点名一个具体的绝对路径。";
	return [
		`C盘防垃圾：拒绝写入 ${label}（${result.path}）。`,
		`原因：${reasons}。`,
		advice
	].join("");
}
/**
* The model-facing refusal for a file-removal tool outside the allowed roots.
* @param target - path the call would delete.
* @param projectRoot - session project root, or null.
* @param config - plugin config.
* @returns the refusal text.
*/
function removeDenyReason(target, projectRoot, config) {
	const temp = tempName(config.tempDir);
	const draft = projectRoot === null ? null : draftDir(projectRoot, draftName(config.draftDir, temp));
	const draftPath = draft?.ok ? draft.dir : `<project>/${temp}/draft`;
	return [
		`C盘瘦身：拒绝直接删除文件 ${target}。`,
		"删除一律先进回收站。改用 trash 工具（paths 传目标路径），误删可还原。",
		`只有草稿夹 ${draftPath} 里的过程文件可以直接删；真要直接删，请让用户把路径加进设置 deleteAllowRoots，或由用户关掉 guardDelete。`
	].join("");
}
/**
* Lowercase a path for user-mention matching.
* @param value - path text.
* @returns forward-slash, lowercase, trailing-slash-free text.
*/
function normalizeForMatch(value) {
	return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
/**
* Test whether a normalized path is too broad to count as a user mention
* (empty, a drive, a share, or the home directory itself).
* @param normalized - normalized path.
* @returns whether it is broad.
*/
function isBroadRoot(normalized) {
	if (normalized === "" || normalized === "." || normalized === "/" || normalized === "~") return true;
	if (/^[a-z]:$/.test(normalized)) return true;
	if (/^\/\/[^/]+(?:\/[^/]+)?$/.test(normalized)) return true;
	const homeNorm = normalizeForMatch(os.homedir());
	return homeNorm !== "" && normalized === homeNorm;
}
/**
* Test whether a normalized path appears in text as a whole path token.
* @param haystack - normalized lowercase text.
* @param needle - normalized lowercase path.
* @returns whether it appears bounded by non-path characters.
*/
function containsPathToken(haystack, needle) {
	if (needle === "") return false;
	let from = 0;
	for (;;) {
		const idx = haystack.indexOf(needle, from);
		if (idx === -1) return false;
		const before = idx > 0 ? haystack[idx - 1] ?? "" : "";
		const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] ?? "" : "";
		const leftOk = before === "" || !/[a-z0-9_.\-/]/.test(before);
		const rightOk = after === "" || after === "/" || !/[a-z0-9_-]/.test(after);
		if (leftOk && rightOk) return true;
		from = idx + 1;
	}
}
/**
* Comparable spellings of a path: its normalized form and its `~` form.
* @param rawPath - path text.
* @returns normalized variants that are not broad roots.
*/
function pathVariants(rawPath) {
	const out = [];
	const norm = normalizeForMatch(rawPath);
	if (!isBroadRoot(norm)) out.push(norm);
	const homeNorm = normalizeForMatch(os.homedir());
	if (homeNorm !== "" && norm.startsWith(`${homeNorm}/`)) {
		const tilde = `~${norm.slice(homeNorm.length)}`;
		if (!isBroadRoot(tilde)) out.push(tilde);
	}
	return out;
}
/**
* Test whether the remembered user text named this target or its directory.
* @param text - the session's latest user message.
* @param target - candidate absolute path.
* @returns whether the user named it.
*/
function mentionedByText(text, target) {
	if (text === void 0 || target === "") return false;
	const haystack = text.replace(/\\/g, "/").toLowerCase();
	const expanded = expandUser(target);
	const candidates = /* @__PURE__ */ new Set([
		...pathVariants(target),
		...pathVariants(expanded),
		...pathVariants(path.dirname(expanded))
	]);
	for (const item of candidates) if (containsPathToken(haystack, item)) return true;
	return false;
}
/**
* Classify one target list as writes, returning the first refusal.
* @param run - guard inputs for this call.
* @param targets - destination paths.
* @param shell - shell dialect for path resolution.
* @param label - what was being written, for the refusal text.
* @returns the refusal text, or null when every target is allowed.
*/
function checkWrites(run, targets, shell, label) {
	for (const target of targets) {
		const result = classify(target, run.remote ? null : run.projectRoot, {
			explicit: mentionedByText(run.promptText, target),
			extraRoots: pathList(run.config.extraAllowed),
			shell,
			remote: run.remote,
			remoteRoot: run.remoteRoot ?? void 0
		});
		if (!result.allowed) return writeDenyReason(result, label, run.remote, run.config.tempDir);
	}
	return null;
}
/**
* Evaluate one tool call against the write and delete guards.
* @param exec - the pending tool execution.
* @param run - guard inputs for this call.
* @returns the refusal text, or null when the call may proceed.
*/
function evaluateCall(exec, run) {
	const name = exec.name;
	const input = asRecord(exec.arguments);
	const config = run.config;
	const resolvedRoot = run.remote ? null : run.projectRoot;
	if (SHELL_TOOLS.has(name)) {
		const command = shellCommand(input);
		if (command === "") return null;
		const shell = name === "pwsh" ? "powershell" : "bash";
		if (config.guardDelete) for (const deletion of findDeletes(command)) {
			const verdict = classifyDelete(resolvedRoot, deletion, config);
			if (verdict !== null) return deleteReason(resolvedRoot, deletion, verdict, config);
		}
		if (config.guardShell) {
			const targets = shellTargets(command);
			if (targets.length === 0) return null;
			if (run.remote) return checkWrites(run, targets, shell, `${name} 命令的写入目标`);
			const workdir = stringAt(input, "workdir");
			const base = workdir === "" ? resolvedRoot ?? void 0 : resolvePath(workdir, resolvedRoot ?? void 0);
			return checkWrites(run, targets.map((target) => isAbsolutePath(expandUser(target)) ? target : resolvePath(target, base, shell)), shell, `${name} 命令的写入目标`);
		}
		return null;
	}
	if (name === "remove_file") {
		if (!config.guardDelete) return null;
		const target = cleanToken(stringAt(input, "file_path"));
		if (target === "") return null;
		if (classifyDelete(resolvedRoot, {
			kind: "remove_file",
			targets: [target],
			recursive: false,
			unresolved: [],
			text: name
		}, config) === null) return null;
		return removeDenyReason(path.isAbsolute(target) ? resolvePath(target) : resolvePath(target, resolvedRoot ?? process.cwd()), resolvedRoot, config);
	}
	if (!config.guardWrite) return null;
	if (name === "str_replace_editor") {
		if (stringAt(input, "command") === "view") return null;
		const target = stringAt(input, "path");
		if (target === "") return null;
		return checkWrites(run, [target], void 0, `工具 ${name} 的目标`);
	}
	if (name === "rename_file") {
		const target = stringAt(input, "destination_path");
		if (target === "") return null;
		return checkWrites(run, [target], void 0, `工具 ${name} 的目标`);
	}
	if (name === "write" || name === "edit" || name === "apply_patch") {
		const targets = fileToolTargets(name, input);
		if (targets.length === 0) return null;
		return checkWrites(run, targets, void 0, `工具 ${name} 的目标`);
	}
	return null;
}
/**
* The root a call's write guard checks against: the session's working directory
* or the deployment default when the call belongs to no session.
* @param ctx - plugin context with the working-directory service.
* @param session - the calling session, when any.
* @returns the absolute project root.
*/
function sessionRoot$1(ctx, session) {
	if (session === void 0) return ctx.workingDirectory.defaultDirectory;
	return ctx.workingDirectory.get(session);
}
/**
* Install the interception pipeline: remember user messages, then deny
* off-limits writes and direct deletions before a tool runs.
* @param ctx - plugin context.
* @param config - plugin config.
*/
function installIntercept(ctx, config) {
	const prompts = /* @__PURE__ */ new Map();
	ctx.on("session/event", (session, event) => {
		if (event.type !== "user/message") return;
		if (event.data.source.kind !== "user") return;
		const text = extractTextContent(event.data.content);
		if (text.trim() === "") return;
		prompts.set(session, text.slice(0, PROMPT_LIMIT));
		if (prompts.size > PROMPT_SESSIONS) {
			const oldest = prompts.keys().next().value;
			if (oldest !== void 0) prompts.delete(oldest);
		}
	});
	ctx.on("session/disposed", (session) => {
		prompts.delete(session);
	});
	ctx.on("tools/pre-execute", async (exec, next) => {
		const session = exec.agent?.session;
		const target = exec;
		const remote = target.environment !== void 0 || target.host !== void 0;
		const cwd = target.environment?.cwd ?? target.host?.cwd;
		const remoteRoot = typeof cwd === "string" && cwd.trim() !== "" ? cwd.trim() : null;
		const root = remote ? null : sessionRoot$1(ctx, session);
		const refusal = evaluateCall(exec, {
			config: resolveConfig(config),
			projectRoot: root,
			remote,
			remoteRoot,
			promptText: session === void 0 ? void 0 : prompts.get(session)
		});
		if (refusal !== null) return {
			kind: "deny",
			reason: refusal
		};
		return next();
	});
}
// lib/types/prompt.js
/**
* The two prompt contributions of the plugin: the stable rule section and the
* per-session runtime context with the project paths and the checkup status.
* @module @deepseek-ai/dsh-disk-guard/prompt
*/
/** Stable name of the rule section. */
const RULES_SECTION_NAME = "disk-guard:rules";
/** Stable name of the project-path context. */
const PATHS_CONTEXT_NAME = "disk-guard:paths";
/**
* Section order: after the tool guidance (`TOOLS_SDK`, 5000) and before the
* deliverable references (9000), so disk rules read with the other tool policy.
*/
const RULES_SECTION_ORDER = 5200;
/** Replacement notice shown when the rule section text changes. */
const RULES_REPLACEMENT = "The disk-guard rules below replace the earlier disk-guard rule section.";
/** Retirement notice shown when the plugin unloads. */
const RULES_RETIREMENT = "The disk-guard plugin was unloaded; its disk hygiene rules no longer apply.";
/**
* Build the merged rules text: the five disk rules from the old disk-diet
* plugin and the project junk-file discipline from the old file guard.
* @param healthEveryDays - configured checkup interval in days.
* @param tempDir - scratch directory name relative to the project root.
* @returns the section text.
*/
function rulesText(healthEveryDays, tempDir = "Temp") {
	return [
		"[Disk guard] 硬盘纪律（插件 disk-guard 每轮注入，优先于默认习惯）",
		"1. 工具包只装一份：能公用的依赖 / 缓存只留一份，放固定位置，所有项目调用同一份，不要每个项目重装一遍。查重先用 deps。",
		"2. 干完活必须验收收尾：确认成果没问题后，把本轮的过程文件清掉。用 sweep 先列清单给用户看，用户点头后 apply=true 并在 paths 里点名要清的路径。",
		`3. 开工前先建草稿文件夹：过程文件（临时脚本、测试截图、转储、半成品、日志）只写 <project>/${tempDir}/draft，不要和正式文件混在一起。用 draft_dir 拿路径并建目录。`,
		`4. 每 ${healthEveryDays} 天给隐藏文件夹体检一次：用 health 列清单交用户人工确认，不要自己删应用数据。`,
		"5. 删除一律先进回收站：不要用 rm / del / Remove-Item / git clean 直接删，改用 trash。只有草稿夹里的过程文件可以直接清空。",
		"",
		"[Disk guard] 项目垃圾文件纪律",
		`- 垃圾只待在当前项目的 ${tempDir}：测试、临时、草稿、日志、缓存、转储、截图产物只写 <project>/${tempDir}/{tests,scripts,cache,out}。`,
		"- 禁止写：桌面、下载、文档、图片、音乐、视频、系统临时目录（%TEMP%、/tmp、/var/tmp、%LOCALAPPDATA%\\Temp）、Windows、Program Files、ProgramData、/usr、/etc、/opt、/Applications、DSH 主目录（$DSH_HOME，缺省 ~/.dsh-uncensored）的 logs / cache / state / backup。",
		"- 项目不在系统盘时，不要往系统盘写任何项目产物；正式源码留在项目树里，不要塞进 Temp。",
		`- 写盘前用 check_path 判断路径；allowed=false 必须换到 <project>/${tempDir}/{tests,scripts,cache,out}，不要原样重试。`,
		"- 跑会读 TMP/TEMP/缓存变量的工具前，先取 temp_env，并在该 shell 里应用。",
		"- 用户本轮明确点名的绝对路径可以写；桌面、下载、文档和系统临时目录仍然不行。完整规则见 skill `disk-guard`。"
	].join("\n");
}
/**
* Render the runtime context that names the project paths and, when due, asks
* the model to remind the user about the health checkup.
* @param input - per-session facts.
* @returns the context text, or an empty string when no session is attached.
*/
function pathsContextText(input) {
	if (input.projectRoot === null) return "";
	const lines = [
		"[Disk guard] 当前项目路径",
		`projectRoot: ${input.projectRoot}`,
		`temp: ${input.temp ?? "<project>/Temp"}（一次性文件放这里：tests / scripts / cache / out）`,
		`draft: ${input.draft ?? "<project>/Temp/draft"}`
	];
	if (input.draftWarning !== void 0 && input.draftWarning !== null && input.draftWarning !== "") lines.push(`配置警告: ${input.draftWarning}`);
	if (input.checkup !== null) lines.push(`体检提醒: 距上次体检已 ${input.checkup.days} 天，超过设定的 ${input.checkup.everyDays} 天。在合适的时候提醒用户做一次隐藏目录体检（用 health 工具列清单，交用户确认后再清理）。`);
	return lines.join("\n");
}
// lib/types/skills.js
/**
* The merged `disk-guard` skill: the five disk rules and the project junk-file
* discipline in one document, registered in memory with `ctx.skills.register()`.
* @module @deepseek-ai/dsh-disk-guard/skills
*/
/** Kebab-case name the skill is addressed by. */
const SKILL_NAME = "disk-guard";
/** Routing description shown in the skill catalog. */
const SKILL_DESCRIPTION = "硬盘纪律：过程文件只写当前项目的 Temp，越界写入会被拒绝，删除一律先进回收站；取草稿夹、收尾清理、隐藏目录体检、依赖只装一份。";
/** Complete skill body. */
const SKILL_CONTENT = [
	"# 磁盘纪律（disk-guard）",
	"",
	"防止 AI 干活时把过程垃圾堆到系统盘、桌面和下载，也防止一抖手把文件永久删掉。插件强制约束行为：越界写入与直接删除会被宿主拒绝，不是建议。",
	"",
	"工具：",
	"",
	"- `project_root` — 解析当前会话的项目根与暂存目录布局（目录名缺省 `Temp`，可用配置 `tempDir` 改）；也可传 `root` 覆盖。",
	"- `tmp_layout` — 推荐的 `<project>/<tempDir>/{tests,scripts,cache,out}`（缺省 `Temp`），不创建文件。",
	"- `check_path` — 判断一次写入是否允许，看 `allowed`（`ok` 只表示分类成功）。",
	"- `temp_env` — 把 TMP / TEMP 与各类缓存关进项目 Temp 的环境变量脚本（powershell / cmd / bash / json）。",
	"- `draft_dir` — 取/建当前项目的草稿夹（缺省 `<project>/<tempDir>/draft`）。",
	"- `sweep` — 收尾清理：列过程文件；用户看过清单后 `apply=true` 加 `paths` 点名，才移入回收站。",
	"- `trash` — 移入系统回收站（可还原），代替 `rm` / `del` / `Remove-Item` / `git clean`。",
	"- `health` — 隐藏目录体检，只出清单，交用户人工确认。",
	"- `deps` — 共享缓存与重复依赖体检，给「只装一份」的方案。",
	"",
	"## 1. 工具包只装一份",
	"",
	"每开一个新项目就重装一整套依赖，几个 G 在硬盘里躺三份，纯属浪费。",
	"",
	"- 能公用的依赖 / 缓存只留一份，放固定位置，所有项目调用同一份。",
	"- 优先用共享 store：pnpm store、`PIP_CACHE_DIR`、`UV_CACHE_DIR`、`HF_HOME`、`CARGO_HOME`、`GOCACHE`。",
	"- monorepo 用 workspace，别让每个子包各装一份 `node_modules`。",
	"- 不要用 `npm install -g` / `pip install --user` 把东西装到系统盘；用项目 venv 或 `node_modules`。",
	"- 先跑 `deps` 看现状，再动手。",
	"",
	"## 2. 干完活必须验收收尾",
	"",
	"AI 干活会冒出一堆中间件、试跑的半成品、一沓测试截图。活干完了，这些还堆在那儿。",
	"",
	"- 确认成果没问题之后，专门收一次尾。",
	"- 先 `sweep` 看清单（默认只列，不动手），把清单给用户过目；用户点头后用 `apply=true`，`paths` 里写用户同意清理的路径（照抄清单里的路径）。不给 `paths` 什么都不动。",
	"- 收尾要在「成果已验证」之后做，别把还在用的中间产物清掉。",
	"",
	"## 3. 开工前先建草稿文件夹",
	"",
	"临时脚本、测试截图跟正式文件混在一起，到最后分不清哪个能删。",
	"",
	"- 开工前先调 `draft_dir`，把路径记下来。",
	"- 所有过程性文件（一次性脚本、转储、日志、截图、半成品）统统丢进去。",
	"- 清理时整目录清空就行，不用一个个判断。正式源码留在项目树里，不要塞进草稿夹。",
	"",
	"## 4. 每月给隐藏文件夹体检",
	"",
	"AI 软件爱往隐藏目录里藏东西：聊天记录、项目副本、生成过的图片、包缓存。",
	"",
	"- 每月跑一次 `health`，拿一张按体积排序的清单。",
	"- 清单交给用户人工过目，用户确认没用了再决定清哪块。",
	"- **不要自己删应用数据**（DSH 主目录的 `state` / `cache` / `backup`、`~/.pi`、浏览器数据）。删错会让软件报错甚至崩掉。",
	"- 超过设定天数没体检时，系统提示词的环境上下文里会出现一行体检提醒；看到就在合适时机提醒用户。",
	"",
	"## 5. 删除一律先进回收站",
	"",
	"怕的就是手一抖，重要文件删了还找不回来。",
	"",
	"- 所有删除走 `trash`，不要 `rm` / `rm -rf` / `del` / `Remove-Item` / `git clean -fdx` / `find -delete` / `shred`。",
	"- 插件会拦住这些命令（以及越界的 `remove_file`），让你改用 `trash`。",
	"- 唯一例外：草稿夹（`<project>/Temp`）里的过程文件可以直接清，因为那里本来就是可牺牲的。",
	"- 回收站会自然过期清空，过了一个月还没人还原，就说明确实不要了。",
	"- 需要还原时告诉用户去系统回收站；插件兜底目录在设置 `trashDir`，缺省 `$DSH_HOME/data/disk-guard/trash`。",
	"",
	"## 6. 垃圾文件只待在项目的 Temp",
	"",
	"1. 先解析项目根（`project_root` 或环境上下文里的 projectRoot），再把测试 / 临时 / 草稿 / 脚本 / 垃圾文件只写到该根目录下的 `Temp`。",
	"2. 优先倾倒场：`<project>/<tempDir>/`（缺省 `Temp`，可用配置 `tempDir` 改名；含 `tests`、`scripts`、`cache`、`out`）。",
	"3. 不要写到其他卷。项目在 `D:` / `/data` / 其他盘时，不要在系统盘创建这些文件。",
	"4. 即使项目本身在系统盘，也只待在该项目文件夹内。不要溢到桌面、下载、文档、图片、系统临时目录、`%LOCALAPPDATA%\\Temp`。",
	"5. 不要把操作系统临时目录、DSH 主目录（`$DSH_HOME`，缺省 `~/.dsh-uncensored`）的 `state` / `cache` / `logs` / `backup`、`~/.cache` 当作项目文件的倾倒场。",
	"6. 优先用相对项目根的路径。工具需要绝对路径时，从项目根生成。",
	"7. 用户要求保留的正式源码放进项目树，不要放进 `Temp`。一次性文件放 `Temp`，用完可删。",
	"",
	"插件开着时，`write` / `edit` / `apply_patch` / `str_replace_editor`（写类命令）/ `rename_file`（目标）的路径越界会被直接拒绝，`bash` / `pwsh` 里明显往垃圾目录重定向、写文件、复制移动也会被拒。被拒后不要原样重试，换到项目的 `Temp`。",
	"",
	"## 文件该写到哪",
	"",
	"| 类型 | 目标 |",
	"| --- | --- |",
	"| 用户要求保留的源码 | 工作区内的 `src/`、`tests/`、`scripts/` 等 |",
	"| 一次性脚本、转储、日志、截图 | `<project>/Temp/scripts`、`<project>/Temp/out` |",
	"| 项目本地缓存 / pytest basetemp | `<project>/Temp/cache`、`<project>/Temp/tests` |",
	"",
	"跑会认临时 / 缓存环境变量的工具前，先调 `temp_env` 并在该 shell 里应用。默认方言：Windows 用 PowerShell，其他系统用 bash。写之前用 `check_path` 检查；`allowed=false` 就必须改路径。",
	"",
	"## 拒绝路径清单",
	"",
	"所有位置都在当前机器上解析，不要写死盘符或用户名。除非当前项目根本身就在该路径里，下列位置一律禁止当垃圾倾倒场：",
	"",
	"- 与项目根不同的卷，尤其是项目不在系统盘时的操作系统盘；",
	"- 系统临时目录：`os.tmpdir()`、`%TEMP%`、`%TMP%`、`%TMPDIR%`、`/tmp`、`/var/tmp`、`/private/tmp`；",
	"- 用户媒体目录：桌面、下载、文档、图片、音乐、视频、电影（`~/…` 以及 XDG user-dirs）；",
	"- Windows：`%LOCALAPPDATA%\\Temp`、`%SystemRoot%`、`%ProgramFiles%`、`%ProgramFiles(x86)%`、`%ProgramData%`、`%SystemDrive%\\Temp`；",
	"- macOS：`/System`、`/Library`、`/Applications`、`~/Library/Caches`、`~/Library/Logs`；",
	"- Linux：`/usr`、`/bin`、`/sbin`、`/etc`、`/opt`、`/var/cache`、`/var/log`、`~/.cache`；",
	"- DSH 主目录的 `logs`、`state`、`cache`、`backup`。",
	"",
	"不要用系统临时目录，改写到这里：一次性文件、项目本地缓存和一次性测试都写 `<project>/Temp`（`tests`、`scripts`、`cache`、`out`）。`temp_env` 会给出一整套脚本（TMP / TEMP / TMPDIR、Python 的 `PYTHONPYCACHEPREFIX` 与 `PIP_CACHE_DIR`、`UV_CACHE_DIR`、npm / pnpm、Go、Rust、Hugging Face）。pytest 用 `--basetemp Temp/tests/pytest`。",
	"",
	"不能当项目根：名为 `Temp` 的倾倒目录、桌面 / 下载本身、用户主目录、AppData、系统临时目录、Windows / Program Files、DSH 主目录、`~/.pi`、`~/.claude`、`~/.agents`。",
	"",
	"## 例外",
	"",
	"仅在用户明确要求时允许：",
	"",
	"- 编辑用户级 Agent 配置，例如 `~/.pi/agent/AGENTS.md`；",
	"- 在 `~/.claude/skills`、`~/.agents/skills` 安装 skill；",
	"- 改 DSH 的 `config` 目录、`skills` 目录或 `profiles` 目录；",
	"- 用户本轮点名的绝对路径或其他卷。`explicit=true` 只是模型自称，工具无法核实；桌面、下载、文档和系统临时目录仍然禁止。",
	"",
	"仍然拒绝：把测试、草稿脚本或垃圾文件倒到桌面、下载、文档或系统临时目录，就算图方便也不行。只读访问仍须遵循宿主权限和用户授权；本 skill 只限制项目产物的写入，不授予新的文件访问权限。",
	"",
	"## 边界",
	"",
	"- 这不是磁盘清理工具本身：它约束行为、出清单、把删除变可逆，不会替用户判断哪些文件「没用」。",
	"- 不是操作系统沙箱、ACL 或备份。拦截是静态启发式，认不出来的命令会放行；真正的强制仍是 DSH 的 sandbox 与审批。",
	"- 体检不删用户数据（只清理兜底回收站里过期的批次）；任何实际清理都要用户确认。",
	"- 插件自己的兜底回收站也会占空间：`health` 会报告它的大小，并按 `trashRetentionDays`（缺省 30 天）清掉过期的批次。"
].join("\n");
/**
* Register the merged skill when the composition provides a skill registry.
* @param ctx - plugin context.
*/
function installSkill(ctx) {
	ctx.inject(["skills"], (child) => {
		child.skills.register({
			name: SKILL_NAME,
			description: SKILL_DESCRIPTION,
			source: "runtime",
			content: SKILL_CONTENT
		});
	});
}
// lib/types/state.js
/**
* Checkup bookkeeping: when the last hidden-directory health check ran and
* when the model was last reminded that one is due. Stored in the DSH home's
* `state` category so it follows `$DSH_HOME`.
* @module @deepseek-ai/dsh-disk-guard/state
*/
/** Milliseconds in one day. */
const DAY_MS = 864e5;
const CACHE_TTL_MS = 6e4;
let cache = null;
/**
* Absolute path of the checkup state file.
* @returns the state file under `$DSH_HOME/state/disk-guard/`.
*/
function stateFile() {
	return dshPath("state", "disk-guard", "checkup.json");
}
/**
* Read the checkup state, cached for a minute per state file.
* @returns the current state; a missing or unreadable file reads as never.
*/
function readState() {
	const file = stateFile();
	const now = Date.now();
	if (cache !== null && cache.file === file && now - cache.at < CACHE_TTL_MS) return cache.value;
	let value = { lastHealthAt: 0 };
	try {
		const raw = fs.readFileSync(file, "utf8");
		const parsed = JSON.parse(raw);
		if (typeof parsed === "object" && parsed !== null) {
			const last = Number(parsed.lastHealthAt);
			value = { lastHealthAt: Number.isFinite(last) ? last : 0 };
		}
	} catch (error) {}
	cache = {
		file,
		at: now,
		value
	};
	return value;
}
/**
* Merge a patch into the checkup state and persist it.
* @param patch - fields to update.
*/
function writeState(patch) {
	const file = stateFile();
	const next = {
		...readState(),
		...patch
	};
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, "utf8");
		cache = {
			file,
			at: Date.now(),
			value: next
		};
	} catch (error) {}
}
/**
* Decide whether a health checkup is due.
* @param now - current epoch milliseconds.
* @param everyDays - configured interval in days.
* @returns the due verdict and the elapsed days.
*/
function checkupDue(now, everyDays) {
	const last = readState().lastHealthAt;
	const dueAt = last > 0 ? last + everyDays * DAY_MS : 0;
	return {
		due: last > 0 && now >= dueAt,
		days: last > 0 ? Math.floor((now - last) / DAY_MS) : 0
	};
}
// lib/types/trash.js
/**
* Cross-platform "move to the trash": the Windows Recycle Bin, the macOS
* Trash, `gio trash` or the XDG trash on Linux, and a plugin-owned recoverable
* directory as the last resort. Nothing here deletes a file permanently.
* @module @deepseek-ai/dsh-disk-guard/trash
*/
const POWERSHELL_TIMEOUT_MS = 6e4;
const MAX_NAME_TRIES = 1e3;
/** Milliseconds between the Windows FILETIME epoch (1601-01-01) and the Unix epoch. */
const FILETIME_EPOCH_OFFSET_MS = 0xa9730b66800;
/**
* PowerShell snippet that sends each path in `$env:DSH_GUARD_TRASH_PATHS`
* (JSON array) to the Recycle Bin. Tabs separate the output columns.
*/
const PS_SCRIPT = [
	"$ErrorActionPreference = 'Stop'",
	"Add-Type -AssemblyName Microsoft.VisualBasic",
	"$sep = [char]9",
	"$items = $env:DSH_GUARD_TRASH_PATHS | ConvertFrom-Json",
	"foreach ($item in $items) {",
	"  try {",
	"    if ([System.IO.Directory]::Exists($item)) {",
	"      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($item, 'OnlyErrorDialogs', 'SendToRecycleBin')",
	"    } elseif ([System.IO.File]::Exists($item)) {",
	"      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($item, 'OnlyErrorDialogs', 'SendToRecycleBin')",
	"    } else {",
	"      Write-Output (\"missing\" + $sep + $item)",
	"      continue",
	"    }",
	"    Write-Output (\"ok\" + $sep + $item)",
	"  } catch {",
	"    Write-Output (\"fail\" + $sep + $item + $sep + $_.Exception.Message)",
	"  }",
	"}"
].join("\n");
/**
* Run a child process to completion, collecting stdout and stderr.
* @param bin - executable name.
* @param args - arguments.
* @param options - extra environment and a kill timeout.
* @returns whether it exited zero and what it printed.
*/
function run(bin, args, options = {}) {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawn(bin, [...args], {
				env: options.env === void 0 ? void 0 : {
					...process.env,
					...options.env
				},
				stdio: [
					"ignore",
					"pipe",
					"pipe"
				],
				windowsHide: true
			});
		} catch (error) {
			resolve({
				ok: false,
				stdout: "",
				stderr: String(error)
			});
			return;
		}
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => {
			try {
				child.kill();
			} catch (error) {}
		}, options.timeout ?? POWERSHELL_TIMEOUT_MS);
		timer.unref();
		child.stdout?.on("data", (chunk) => {
			stdout += String(chunk);
		});
		child.stderr?.on("data", (chunk) => {
			stderr += String(chunk);
		});
		child.on("error", (error) => {
			clearTimeout(timer);
			resolve({
				ok: false,
				stdout,
				stderr: error.message
			});
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({
				ok: code === 0,
				stdout,
				stderr
			});
		});
	});
}
/**
* Test whether a path is free; only a definite ENOENT counts as free, so an
* unreadable destination is treated as occupied and never overwritten.
* @param target - candidate path.
* @returns whether nothing occupies it.
*/
function vacant(target) {
	try {
		fs.lstatSync(target);
		return false;
	} catch (error) {
		return (typeof error === "object" && error !== null && "code" in error ? error.code : void 0) === "ENOENT";
	}
}
/**
* Pick a free name inside a directory, appending ` (n)` before the extension.
* @param dir - destination directory.
* @param name - original base name.
* @returns a free path, or null when none is found.
*/
function uniqueName(dir, name) {
	const ext = path.extname(name);
	const stem = ext === "" ? name : name.slice(0, -ext.length);
	for (let index = 0; index < MAX_NAME_TRIES; index += 1) {
		const candidate = path.join(dir, index === 0 ? name : `${stem} (${index})${ext}`);
		if (vacant(candidate)) return candidate;
	}
	return null;
}
/**
* Rename a path into a trash directory on the same volume. Cross-volume moves
* (EXDEV) are refused rather than copied: a large directory would copy for a
* long time and pull another volume's data onto this one.
* @param target - path to move.
* @param dir - trash directory.
* @returns the move outcome.
*/
function moveInto(target, dir) {
	try {
		fs.mkdirSync(dir, { recursive: true });
		const destination = uniqueName(dir, path.basename(target));
		if (destination === null) return {
			ok: false,
			error: `no free name in ${dir}`
		};
		fs.renameSync(target, destination);
		return {
			ok: true,
			destination
		};
	} catch (error) {
		if ((typeof error === "object" && error !== null && "code" in error ? error.code : void 0) === "EXDEV") return {
			ok: false,
			error: "target is on another volume; move it to the trash manually"
		};
		return {
			ok: false,
			error: error instanceof Error ? error.message : String(error)
		};
	}
}
/**
* Timestamp used to name one fallback-trash batch.
* @returns `YYYYMMDD-HHMMSS` in local time.
*/
function stamp() {
	const now = /* @__PURE__ */ new Date();
	const pad = (value) => String(value).padStart(2, "0");
	return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}
/**
* The plugin-owned recoverable trash directory used when the platform trash is unavailable.
* @param rootOverride - configured `trashDir`, when set.
* @returns the absolute trash root.
*/
function fallbackTrashRoot(rootOverride) {
	return rootOverride !== void 0 && rootOverride.trim() !== "" ? resolvePath(rootOverride) : dshPath("data", "disk-guard", "trash");
}
/**
* Write an XDG `.trashinfo` record so desktop environments can restore a moved path.
* @param infoDir - the XDG trash `info` directory.
* @param name - trash entry name.
* @param target - original absolute path.
*/
function writeTrashInfo(infoDir, name, target) {
	try {
		fs.mkdirSync(infoDir, { recursive: true });
		const body = [
			"[Trash Info]",
			`Path=${encodeURI(resolvePath(target)).replace(/#/g, "%23")}`,
			`DeletionDate=${(/* @__PURE__ */ new Date()).toISOString().replace(/\.\d+Z$/, "")}`,
			""
		].join("\n");
		fs.writeFileSync(path.join(infoDir, `${name}.trashinfo`), body, "utf8");
	} catch (error) {}
}
/**
* Build the `$I` metadata record that makes a `$R` entry restorable from the
* Windows Recycle Bin: version 2 header, original size, deletion FILETIME, and
* the original absolute path as UTF-16LE.
* @param originalPath - absolute path the entry came from.
* @param size - original size in bytes; zero for directories.
* @param deletedAt - deletion time in epoch milliseconds.
* @returns the `$I` file content.
*/
function recycleBinRecord(originalPath, size, deletedAt) {
	const header = Buffer.alloc(24);
	header.writeBigUInt64LE(2n, 0);
	header.writeBigUInt64LE(BigInt(Math.max(0, Math.trunc(size))), 8);
	header.writeBigUInt64LE(BigInt(deletedAt + FILETIME_EPOCH_OFFSET_MS) * 10000n, 16);
	return Buffer.concat([header, Buffer.from(`${originalPath}\0`, "utf16le")]);
}
/**
* Read the current user's security identifier, which names the per-user
* Recycle Bin directory on each drive.
* @returns the SID, or null when `whoami` cannot report it.
*/
async function windowsSid() {
	const result = await run("whoami.exe", [
		"/user",
		"/fo",
		"csv",
		"/nh"
	], { timeout: 1e4 });
	if (!result.ok) return null;
	return /"(S-\d-(?:\d+-)+\d+)"/.exec(result.stdout)?.[1] ?? null;
}
/**
* Write the `$I` record and move the path to its `$R` partner inside the
* drive's Recycle Bin. This is the same layout the Explorer uses, so the entry
* is restorable without PowerShell or the VisualBasic file API.
* @param target - absolute path on the drive.
* @param binDir - the user's Recycle Bin directory on that drive.
* @returns the destination, or an error text.
*/
function moveToRecycleBin(target, binDir) {
	let stat;
	try {
		stat = fs.lstatSync(target);
	} catch (error) {
		return {
			ok: false,
			error: error instanceof Error ? error.message : String(error)
		};
	}
	const size = stat.isFile() ? stat.size : 0;
	for (let attempt = 0; attempt < MAX_NAME_TRIES; attempt += 1) {
		const id = randomBytes(4).toString("hex").toUpperCase();
		const info = path.join(binDir, `$I${id}`);
		const data = path.join(binDir, `$R${id}`);
		if (!vacant(info) || !vacant(data)) continue;
		try {
			fs.writeFileSync(info, recycleBinRecord(target, size, Date.now()), { flag: "wx" });
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
		try {
			fs.renameSync(target, data);
			return {
				ok: true,
				destination: data
			};
		} catch (error) {
			try {
				fs.unlinkSync(info);
			} catch (cleanup) {}
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error)
			};
		}
	}
	return {
		ok: false,
		error: "no free Recycle Bin name"
	};
}
/**
* Send paths to the Windows Recycle Bin without PowerShell, by writing the
* `$I` metadata record and moving the path to its `$R` partner.
* @param targets - absolute paths.
* @returns one result per target.
*/
async function windowsTrashNative(targets) {
	const sid = await windowsSid();
	if (sid === null) return targets.map((target) => ({
		path: target,
		ok: false,
		method: "recycle-bin",
		destination: "",
		error: "user SID unavailable",
		size: 0
	}));
	const bins = /* @__PURE__ */ new Map();
	const binFor = (target) => {
		const root = path.parse(target).root;
		if (root === "" || root === path.sep) return null;
		if (!bins.has(root)) {
			const candidate = path.join(root, "$Recycle.Bin", sid);
			try {
				fs.accessSync(candidate, fs.constants.W_OK);
				bins.set(root, candidate);
			} catch (error) {
				bins.set(root, null);
			}
		}
		return bins.get(root) ?? null;
	};
	return targets.map((target) => {
		const binDir = binFor(target);
		if (binDir === null) return {
			path: target,
			ok: false,
			method: "recycle-bin",
			destination: "",
			error: "no Recycle Bin on this drive",
			size: 0
		};
		const moved = moveToRecycleBin(target, binDir);
		return moved.ok ? {
			path: target,
			ok: true,
			method: "recycle-bin",
			destination: moved.destination,
			error: "",
			size: 0
		} : {
			path: target,
			ok: false,
			method: "recycle-bin",
			destination: "",
			error: moved.error,
			size: 0
		};
	});
}
/**
* Send paths to the Windows Recycle Bin through the VisualBasic file API.
* @param targets - absolute paths.
* @returns one result per target.
*/
async function windowsTrash(targets) {
	const result = await run("powershell.exe", [
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy",
		"Bypass",
		"-Command",
		PS_SCRIPT
	], { env: { DSH_GUARD_TRASH_PATHS: JSON.stringify(targets) } });
	if (!result.ok && result.stdout === "") {
		const error = result.stderr.trim() || "powershell failed";
		return targets.map((target) => ({
			path: target,
			ok: false,
			method: "recycle-bin",
			destination: "",
			error,
			size: 0
		}));
	}
	const lines = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	return targets.map((target) => {
		const line = lines.find((item) => item.endsWith(target) || item.includes(target));
		if (line === void 0) return {
			path: target,
			ok: false,
			method: "recycle-bin",
			destination: "",
			error: result.stderr.trim() || "no output",
			size: 0
		};
		if (line.startsWith("ok	")) return {
			path: target,
			ok: true,
			method: "recycle-bin",
			destination: "",
			error: "",
			size: 0
		};
		if (line.startsWith("missing	")) return {
			path: target,
			ok: true,
			method: "missing",
			destination: "",
			error: "",
			size: 0
		};
		return {
			path: target,
			ok: false,
			method: "recycle-bin",
			destination: "",
			error: line.split("	")[2] ?? "recycle bin refused",
			size: 0
		};
	});
}
/**
* Send paths to the XDG trash: `gio trash` when available, then a direct move into `~/.local/share/Trash`.
* @param targets - absolute paths.
* @returns one result per target.
*/
async function linuxTrash(targets) {
	const results = [];
	const dataHome = process.env.XDG_DATA_HOME ?? path.join(homeDir(), ".local", "share");
	for (const target of targets) {
		const viaGio = await run("gio", [
			"trash",
			"--",
			target
		], { timeout: 2e4 });
		if (viaGio.ok) {
			results.push({
				path: target,
				ok: true,
				method: "gio-trash",
				destination: "",
				error: "",
				size: 0
			});
			continue;
		}
		const filesDir = path.join(dataHome, "Trash", "files");
		const infoDir = path.join(dataHome, "Trash", "info");
		const moved = moveInto(target, filesDir);
		if (moved.ok) {
			writeTrashInfo(infoDir, path.basename(moved.destination), target);
			results.push({
				path: target,
				ok: true,
				method: "xdg-trash",
				destination: moved.destination,
				error: "",
				size: 0
			});
			continue;
		}
		results.push({
			path: target,
			ok: false,
			method: "xdg-trash",
			destination: "",
			error: moved.error || viaGio.stderr.trim(),
			size: 0
		});
	}
	return results;
}
/**
* Move paths into the macOS `~/.Trash` directory.
* @param targets - absolute paths.
* @returns one result per target.
*/
function macTrash(targets) {
	const trash = path.join(homeDir(), ".Trash");
	return targets.map((target) => {
		const moved = moveInto(target, trash);
		return moved.ok ? {
			path: target,
			ok: true,
			method: "finder-trash",
			destination: moved.destination,
			error: "",
			size: 0
		} : {
			path: target,
			ok: false,
			method: "finder-trash",
			destination: "",
			error: moved.error,
			size: 0
		};
	});
}
/**
* Move paths into one timestamped directory under the fallback trash root.
* @param targets - absolute paths.
* @param rootOverride - configured `trashDir`, when set.
* @returns one result per target.
*/
function fallbackTrash(targets, rootOverride) {
	const dir = path.join(fallbackTrashRoot(rootOverride), stamp());
	return targets.map((target) => {
		const moved = moveInto(target, dir);
		return moved.ok ? {
			path: target,
			ok: true,
			method: "plugin-trash",
			destination: moved.destination,
			error: "",
			size: 0
		} : {
			path: target,
			ok: false,
			method: "plugin-trash",
			destination: "",
			error: moved.error,
			size: 0
		};
	});
}
/**
* Move paths into the trash. Paths that do not exist report `missing`; when the
* platform trash refuses a path it falls back to the plugin-owned directory.
* @param targets - paths to move.
* @param options - dry run, platform override, and fallback trash root.
* @returns one result per input path.
*/
async function toTrash(targets, options = {}) {
	const platform = options.platform ?? process.platform;
	const list = targets.map((item) => resolvePath(item)).filter((item) => item !== "");
	if (list.length === 0) return [];
	if (options.dryRun === true) {
		const deadline = Date.now() + 3e3;
		const planned = [];
		for (const target of list) {
			const measured = await measure(target, { deadline });
			planned.push({
				path: target,
				ok: true,
				method: "dry-run",
				destination: "",
				error: "",
				size: measured.bytes
			});
		}
		return planned;
	}
	const live = list.filter((target) => exists(target));
	const missing = list.filter((target) => !exists(target)).map((target) => ({
		path: target,
		ok: true,
		method: "missing",
		destination: "",
		error: "",
		size: 0
	}));
	if (live.length === 0) return missing;
	let handled;
	if (platform === "win32") {
		handled = await windowsTrash(live);
		const refused = handled.filter((item) => !item.ok).map((item) => item.path);
		if (refused.length > 0) {
			const native = await windowsTrashNative(refused);
			const byPath = new Map(native.map((item) => [item.path, item]));
			handled = handled.map((item) => byPath.get(item.path) ?? item);
		}
	} else if (platform === "darwin") handled = macTrash(live);
	else if (platform === "linux") handled = await linuxTrash(live);
	else handled = live.map((target) => ({
		path: target,
		ok: false,
		method: "unsupported",
		destination: "",
		error: "unsupported platform",
		size: 0
	}));
	const retry = handled.filter((item) => !item.ok).map((item) => item.path);
	if (retry.length > 0) {
		const salvaged = fallbackTrash(retry, options.trashRoot);
		const byPath = new Map(salvaged.map((item) => [item.path, item]));
		handled = handled.map((item) => byPath.get(item.path) ?? item);
	}
	return [...handled, ...missing];
}
/**
* Report how much space the fallback trash currently occupies.
* @param rootOverride - configured `trashDir`, when set.
* @returns the root, its byte count, and a human-readable size.
*/
async function trashUsage(rootOverride) {
	const root = fallbackTrashRoot(rootOverride);
	const measured = await measure(root, { deadline: Date.now() + 3e3 });
	return {
		root,
		bytes: measured.bytes,
		text: humanSize(measured.bytes)
	};
}
/**
* Remove fallback-trash batches older than the retention window. Only the
* plugin's own `YYYYMMDD-HHMMSS` batch directories under the fallback trash
* root are considered; the system Recycle Bin and the XDG trash are never touched.
* @param rootOverride - configured `trashDir`, when set.
* @param retentionDays - days to keep a batch; zero or less disables pruning.
* @param now - current epoch milliseconds.
* @returns how many batches and bytes were freed.
*/
async function pruneFallbackTrash(rootOverride, retentionDays, now = Date.now()) {
	if (!(retentionDays > 0)) return {
		batches: 0,
		bytes: 0,
		freed: humanSize(0)
	};
	const root = fallbackTrashRoot(rootOverride);
	let entries;
	try {
		entries = fs.readdirSync(root, { withFileTypes: true });
	} catch (error) {
		return {
			batches: 0,
			bytes: 0,
			freed: humanSize(0)
		};
	}
	const cutoff = now - retentionDays * 864e5;
	let batches = 0;
	let bytes = 0;
	for (const entry of entries) {
		if (!entry.isDirectory() || !/^\d{8}-\d{6}$/.test(entry.name)) continue;
		const dir = path.join(root, entry.name);
		let stat;
		try {
			stat = fs.statSync(dir);
		} catch (error) {
			continue;
		}
		if (stat.mtimeMs > cutoff) continue;
		const measured = await measure(dir, { deadline: Date.now() + 2e3 });
		try {
			fs.rmSync(dir, {
				recursive: true,
				force: true
			});
		} catch (error) {
			continue;
		}
		batches += 1;
		bytes += measured.bytes;
	}
	return {
		batches,
		bytes,
		freed: humanSize(bytes)
	};
}
os.platform();
// lib/types/scan.js
/**
* Three read-only scans: sweep candidates for the end-of-task cleanup, the
* hidden-directory health check, and the duplicate-tool-cache inspection.
* Nothing here deletes; callers hand chosen paths to `trash.ts`.
* @module @deepseek-ai/dsh-disk-guard/scan
*/
const WIN = process.platform === "win32";
const DARWIN = process.platform === "darwin";
/** Sweep candidate kinds. */
const SWEEP_KINDS = [
	"draft",
	"caches",
	"logs"
];
/** Well-known rebuildable cache directories matched at any depth under the project root. */
const PROJECT_CACHE_DIRS = [
	".pytest_cache",
	".mypy_cache",
	".ruff_cache",
	".turbo",
	".nyc_output",
	".parcel-cache",
	".eslintcache",
	".stylelintcache",
	".gradle",
	".tox",
	".nox",
	"coverage",
	"htmlcov",
	"target/debug",
	"target/release",
	".next/cache",
	"node_modules/.cache",
	"node_modules/.vite",
	".venv/.cache"
];
const PROJECT_JUNK_FILE = /\.(?:log|tmp|temp|bak|orig|rej|dmp|stackdump|heapsnapshot|etl)$/i;
const MAX_SWEEP_DEPTH = 4;
const MAX_SWEEP_ITEMS = 400;
/**
* Walk a project tree breadth-first to a bounded depth, skipping symbolic links
* and the usual dependency directories.
* @param root - directory to walk.
* @param options - depth bound, deadline, and per-entry visitor.
*/
async function walkDirs(root, options = {}) {
	const depth = options.depth ?? MAX_SWEEP_DEPTH;
	const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
	const skip = /* @__PURE__ */ new Set([
		".git",
		"node_modules",
		".hg",
		".svn"
	]);
	const stack = [{
		dir: resolvePath(root),
		level: 0
	}];
	while (stack.length > 0 && Date.now() < deadline) {
		const current = stack.pop();
		if (current === void 0) break;
		let entries;
		try {
			entries = await fs.promises.readdir(current.dir, { withFileTypes: true });
		} catch (error) {
			continue;
		}
		for (const entry of entries) {
			const target = path.join(current.dir, entry.name);
			if (entry.isSymbolicLink()) continue;
			if (entry.isDirectory()) {
				const visited = {
					path: target,
					name: entry.name,
					level: current.level,
					kind: "dir"
				};
				await options.visit?.(visited);
				if (current.level + 1 < depth && !skip.has(entry.name)) stack.push({
					dir: target,
					level: current.level + 1
				});
				continue;
			}
			if (entry.isFile()) await options.visit?.({
				path: target,
				name: entry.name,
				level: current.level,
				kind: "file"
			});
		}
	}
}
/**
* Scan a project for cleanup candidates: the draft folder, whitelisted cache
* directories, and stray log or temp files. Candidates whose real location
* escapes the project through a symbolic link are never listed.
* @param projectRoot - absolute project root.
* @param options - kinds to include, draft folder name, and scan budget.
* @returns the candidates, largest first.
*/
async function scanSweep(projectRoot, options = {}) {
	const include = new Set(options.include ?? SWEEP_KINDS);
	const deadline = Date.now() + (options.budgetMs ?? 4e3);
	const root = resolvePath(projectRoot);
	const realRoot = realLocation(root);
	const inProject = (target) => isInside(realLocation(target, { follow: false }), realRoot);
	const draft = draftDir(root, options.draftName);
	const items = [];
	if (include.has("draft") && draft.ok && exists(draft.dir) && inProject(draft.dir)) {
		const measured = await measure(draft.dir, { deadline });
		items.push({
			path: draft.dir,
			label: "草稿夹（整个目录可清空）",
			kind: "draft",
			safe: true,
			bytes: measured.bytes,
			files: measured.files
		});
	}
	if (include.has("caches")) {
		for (const rel of PROJECT_CACHE_DIRS) {
			const target = path.join(root, ...rel.split("/"));
			if (!exists(target) || !inProject(target)) continue;
			const measured = await measure(target, { deadline });
			if (measured.bytes <= 0) continue;
			items.push({
				path: target,
				label: `缓存 ${rel}`,
				kind: "cache",
				safe: true,
				bytes: measured.bytes,
				files: measured.files
			});
		}
		await walkDirs(root, {
			depth: MAX_SWEEP_DEPTH,
			deadline,
			visit: async (entry) => {
				if (items.length >= MAX_SWEEP_ITEMS) return;
				if (entry.kind !== "dir") return;
				if (![
					"__pycache__",
					".cache",
					".sass-cache"
				].includes(entry.name)) return;
				if (items.some((item) => isInside(entry.path, item.path))) return;
				const measured = await measure(entry.path, { deadline });
				if (measured.bytes <= 0) return;
				items.push({
					path: entry.path,
					label: `缓存 ${entry.name}`,
					kind: "cache",
					safe: true,
					bytes: measured.bytes,
					files: measured.files
				});
			}
		});
	}
	if (include.has("logs")) await walkDirs(root, {
		depth: MAX_SWEEP_DEPTH,
		deadline,
		visit: async (entry) => {
			if (items.length >= MAX_SWEEP_ITEMS) return;
			if (entry.kind !== "file" || !PROJECT_JUNK_FILE.test(entry.name)) return;
			if (items.some((item) => isInside(entry.path, item.path))) return;
			let stat;
			try {
				stat = await fs.promises.stat(entry.path);
			} catch (error) {
				return;
			}
			items.push({
				path: entry.path,
				label: "散落的日志 / 临时文件",
				kind: "log",
				safe: false,
				bytes: stat.size,
				files: 1
			});
		}
	});
	items.sort((a, b) => b.bytes - a.bytes);
	return {
		items,
		totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
		draftDir: draft.ok ? draft.dir : null,
		truncated: items.length >= MAX_SWEEP_ITEMS
	};
}
/**
* Hidden directories under the home directory that tend to grow without bound.
* @returns absolute paths with Chinese labels.
*/
function homeTargets() {
	const home = homeDir();
	const list = [
		[".npm", "npm 缓存"],
		[".cache", "通用缓存（pip / uv / huggingface / playwright…）"],
		[".cargo/registry", "Cargo 依赖源"],
		[".rustup", "Rust 工具链"],
		[".gradle", "Gradle 缓存"],
		[".m2", "Maven 本地仓库"],
		[".conda", "Conda 包缓存"],
		[".ollama", "本地模型"],
		[".pnpm-store", "pnpm 全局 store"],
		[".yarn/cache", "Yarn 缓存"],
		[".nuget", "NuGet 缓存"],
		[".vscode/extensions", "VS Code 扩展"],
		[".local/share/Trash", "用户回收站"],
		[".local/share/pnpm/store", "pnpm store"],
		[".docker", "Docker 数据"],
		[".lmstudio", "LM Studio 模型"]
	];
	if (WIN) {
		if ((process.env.LOCALAPPDATA ?? "") !== "") list.push(["AppData/Local/pip/Cache", "pip 缓存"], ["AppData/Local/npm-cache", "npm 缓存"], ["AppData/Local/pnpm-cache", "pnpm 缓存"], ["AppData/Local/uv", "uv 缓存"], ["AppData/Local/Yarn", "Yarn 缓存"], ["AppData/Local/Docker", "Docker 数据"], ["AppData/Local/Google/Chrome/User Data", "Chrome 用户数据"], ["AppData/Local/Microsoft/Edge/User Data", "Edge 用户数据"], ["AppData/Local/Temp", "系统临时目录"]);
	} else if (DARWIN) list.push(["Library/Caches", "macOS 应用缓存"], ["Library/Logs", "macOS 日志"], ["Library/Containers/com.docker.docker", "Docker 数据"], ["Library/Application Support/Code", "VS Code 数据"]);
	return list.map(([rel, label]) => ({
		path: path.join(home, ...rel.split("/")),
		label
	}));
}
/**
* The DSH home data directories worth reporting, whose loss resets logs, caches, or sessions.
* @returns absolute paths with Chinese labels.
*/
function appTargets() {
	return [
		{
			path: dshPath("state"),
			label: "DSH 状态 / 日志"
		},
		{
			path: dshPath("cache"),
			label: "DSH 缓存"
		},
		{
			path: dshPath("backup"),
			label: "DSH 备份"
		},
		{
			path: dshHomePath("logs"),
			label: "DSH 日志"
		},
		{
			path: path.join(homeDir(), ".pi"),
			label: "Agent 运行时数据（会话 / 图片）"
		}
	];
}
/**
* List the largest hidden directories for a human to review. Never deletes.
* @param options - scope, thresholds, top count, budget, and trash root.
* @returns the sorted entries within the top count.
*/
async function scanHealth(options = {}) {
	const deadline = Date.now() + (options.budgetMs ?? 6e3);
	const minSizeMB = options.minSizeMB ?? 100;
	const minBytes = Math.max(0, minSizeMB) * 1024 * 1024;
	const top = Math.max(1, Math.min(50, options.top ?? 15));
	const scope = options.scope ?? "all";
	const entries = [];
	const push = async (target, label, note) => {
		if (Date.now() >= deadline) return;
		if (!isDirectory(target)) return;
		const measured = await measure(target, { deadline });
		if (measured.bytes < minBytes) return;
		entries.push({
			path: target,
			label,
			note,
			bytes: measured.bytes,
			partial: measured.partial
		});
	};
	if ((scope === "project" || scope === "all") && options.projectRoot !== null && options.projectRoot !== void 0) {
		const root = resolvePath(options.projectRoot);
		for (const item of (await childSizes(root, { deadline })).slice(0, 20)) {
			if (item.bytes < minBytes) continue;
			entries.push({
				path: item.path,
				label: `项目内 ${item.name}`,
				note: item.name === "node_modules" || item.name === ".venv" || item.name === "venv" ? "依赖目录：可在多个项目间共享一份（见 deps）" : "项目内大目录，确认后再清",
				bytes: item.bytes,
				partial: item.partial
			});
		}
	}
	if (scope === "home" || scope === "all") for (const item of homeTargets()) await push(item.path, item.label, "隐藏缓存：先确认没有正在跑的任务再清");
	if (scope === "app" || scope === "all") for (const item of appTargets()) await push(item.path, item.label, "应用自己的数据：删之前确认没有要保留的会话");
	const usage = await trashUsage(options.trashRoot);
	entries.sort((a, b) => b.bytes - a.bytes);
	const picked = entries.slice(0, top);
	return {
		entries: picked,
		totalBytes: picked.reduce((sum, item) => sum + item.bytes, 0),
		scanned: entries.length,
		truncated: entries.length > picked.length,
		trash: usage,
		minSizeMB
	};
}
/**
* The shared cache and package-store locations that decide whether tooling is installed once.
* @returns one entry per cache family.
*/
function sharedLocations() {
	const env = process.env;
	const home = homeDir();
	const localAppData = env.LOCALAPPDATA ?? home;
	return [
		{
			key: "npm 缓存",
			path: env.npm_config_cache ?? path.join(WIN ? localAppData : home, WIN ? "npm-cache" : ".npm")
		},
		{
			key: "pnpm store",
			path: env.PNPM_STORE_DIR ?? path.join(home, WIN ? "AppData/Local/pnpm" : ".local/share/pnpm/store")
		},
		{
			key: "pip 缓存",
			path: env.PIP_CACHE_DIR ?? path.join(WIN ? localAppData : home, WIN ? "pip/Cache" : ".cache/pip")
		},
		{
			key: "uv 缓存",
			path: env.UV_CACHE_DIR ?? path.join(WIN ? localAppData : home, WIN ? "uv" : ".cache/uv")
		},
		{
			key: "HuggingFace",
			path: env.HF_HOME ?? path.join(home, ".cache/huggingface")
		},
		{
			key: "Cargo",
			path: env.CARGO_HOME ?? path.join(home, ".cargo")
		},
		{
			key: "Go",
			path: env.GOCACHE ?? path.join(home, WIN ? "AppData/Local/go-build" : ".cache/go-build")
		},
		{
			key: "Gradle",
			path: env.GRADLE_USER_HOME ?? path.join(home, ".gradle")
		}
	];
}
/**
* Measure shared caches and duplicate dependency directories under the project.
* @param options - project root and scan budget.
* @returns measurements and concrete consolidation suggestions.
*/
async function scanDeps(options = {}) {
	const deadline = Date.now() + (options.budgetMs ?? 5e3);
	const root = options.projectRoot === null || options.projectRoot === void 0 ? null : resolvePath(options.projectRoot);
	const locations = [];
	for (const item of sharedLocations()) {
		const target = resolvePath(item.path);
		const measured = isDirectory(target) ? await measure(target, {
			deadline,
			maxEntries: 2e4
		}) : {
			bytes: 0,
			files: 0
		};
		locations.push({
			key: item.key,
			path: target,
			bytes: measured.bytes,
			exists: measured.bytes > 0
		});
	}
	const duplicates = [];
	if (root !== null) await walkDirs(root, {
		depth: 4,
		deadline,
		visit: async (entry) => {
			if (entry.kind !== "dir") return;
			if (![
				"node_modules",
				".venv",
				"venv",
				"env",
				".conda"
			].includes(entry.name)) return;
			const measured = await measure(entry.path, {
				deadline,
				maxEntries: 2e4
			});
			if (measured.bytes <= 0) return;
			duplicates.push({
				path: entry.path,
				name: entry.name,
				relative: path.relative(root, entry.path) || entry.name,
				bytes: measured.bytes
			});
		}
	});
	duplicates.sort((a, b) => b.bytes - a.bytes);
	const nodeModules = duplicates.filter((item) => item.name === "node_modules");
	const venvs = duplicates.filter((item) => item.name !== "node_modules");
	const suggestions = [];
	if (nodeModules.length > 1) suggestions.push(`项目里有 ${nodeModules.length} 份 node_modules（合计 ${humanSize(nodeModules.reduce((sum, item) => sum + item.bytes, 0))}）：改成 workspace + pnpm，store 共用一份，其余目录只留软链接。`);
	if (venvs.length > 1) suggestions.push("项目里有多个虚拟环境：只保留一个，其余删除；包缓存统一走 PIP_CACHE_DIR / UV_CACHE_DIR。");
	const scattered = locations.filter((item) => item.exists && item.bytes > 0);
	if (scattered.length >= 3) suggestions.push(`共享缓存分散在 ${scattered.length} 处：把 npm / pnpm / pip / uv / HF 都指到同一个非系统盘目录（temp_env 能给现成脚本）。`);
	return {
		locations,
		duplicates: duplicates.slice(0, 20),
		nodeModules,
		venvs,
		suggestions,
		totalDuplicateBytes: duplicates.reduce((sum, item) => sum + item.bytes, 0)
	};
}
// lib/types/tools/common.js
/**
* Helpers shared by the disk-guard tool registrations: project-root resolution
* from the tool execution, the Temp layout text, and trash-root override reads.
* @module @deepseek-ai/dsh-disk-guard/tools/common
*/
/**
* The absolute directory a tool call operates in: its session's working
* directory, or the deployment default when the call belongs to no session.
* @param ctx - plugin context with the working-directory service.
* @param exec - the tool execution.
* @returns the absolute root.
*/
function sessionRoot(ctx, exec) {
	const session = exec.agent?.session;
	if (session === void 0) return ctx.workingDirectory.defaultDirectory;
	return ctx.workingDirectory.get(session);
}
/**
* Resolve and validate the project root of a tool call.
* @param ctx - plugin context.
* @param override - the call's optional `root` argument.
* @param exec - the tool execution.
* @returns the validated root or the reason it is unavailable.
*/
function resolveToolRoot(ctx, override, exec) {
	return resolveProjectRoot({
		explicit: typeof override === "string" && override.trim() !== "" ? override.trim() : void 0,
		workspace: sessionRoot(ctx, exec)
	});
}
/**
* Resolve the project root or fail the call with `ToolContextUnavailableError`.
* @param ctx - plugin context.
* @param override - the call's optional `root` argument.
* @param exec - the tool execution.
* @returns the validated project root.
*/
function requireRoot(ctx, override, exec) {
	const resolved = resolveToolRoot(ctx, override, exec);
	if (!resolved.ok) throw new ToolContextUnavailableError(resolved.error);
	return resolved.projectRoot;
}
/**
* Render the Temp layout lines shared by `project_root` and `tmp_layout`.
* @param projectRoot - absolute project root.
* @param layout - Temp directories.
* @returns the multi-line layout text.
*/
function layoutText(projectRoot, layout) {
	return [
		`projectRoot: ${projectRoot}`,
		`tmp: ${layout.tmp}`,
		`tests: ${layout.tests}`,
		`scripts: ${layout.scripts}`,
		`cache: ${layout.cache}`,
		`out: ${layout.out}`
	].join("\n");
}
/**
* The configured fallback trash directory, when one is set.
* @param trashDir - configured `trashDir`.
* @returns the resolved trash root, or undefined to use the DSH home default.
*/
function trashRootOverride(trashDir) {
	const raw = (trashDir ?? "").trim();
	return raw === "" ? void 0 : resolvePath(raw);
}
// lib/types/tools/deps.js
/**
* The `deps` tool: report where the shared caches live and whether the project
* installed dependencies more than once. Read-only.
* @module @deepseek-ai/dsh-disk-guard/tools/deps
*/
const DEPS_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		totalDuplicateBytes: {
			type: "number",
			required: true
		},
		duplicates: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					name: {
						type: "string",
						required: true
					},
					relative: {
						type: "string",
						required: true
					},
					bytes: {
						type: "number",
						required: true
					}
				}
			}
		},
		locations: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					key: {
						type: "string",
						required: true
					},
					path: {
						type: "string",
						required: true
					},
					bytes: {
						type: "number",
						required: true
					},
					exists: {
						type: "boolean",
						required: true
					}
				}
			}
		},
		suggestions: {
			type: "array",
			required: true,
			items: { type: "string" }
		}
	}
};
/**
* Render the dependency report as text.
* @param value - the deps value.
* @returns the report text.
*/
function depsText(value) {
	const lines = [
		"ok=true",
		`项目依赖目录合计: ${humanSize(value.totalDuplicateBytes)}（${value.duplicates.length} 处）`,
		"",
		"共享缓存位置："
	];
	for (const item of value.locations) {
		const size = item.exists ? humanSize(item.bytes) : "未使用";
		lines.push(`- ${size.padStart(10)}  ${item.key}  ${item.path}`);
	}
	if (value.duplicates.length > 0) {
		lines.push("", "项目内依赖目录：");
		for (const item of value.duplicates) lines.push(`- ${humanSize(item.bytes).padStart(10)}  ${item.relative}`);
	}
	lines.push("");
	if (value.suggestions.length > 0) {
		lines.push("只装一份的建议：");
		for (const item of value.suggestions) lines.push(`- ${item}`);
	} else lines.push("没发现明显重复：依赖与缓存已经是单份。");
	lines.push("", "这是只读体检；要清哪一份，先用 health 看清单，再让用户确认。");
	return lines.join("\n");
}
/**
* Register the `deps` tool.
* @param ctx - plugin context.
*/
function registerDepsTool(ctx) {
	ctx.tools.register(defineTool({
		name: "deps",
		description: "Tooling-installed-once check: report where the shared caches (npm, pnpm, pip, uv, HuggingFace, cargo, go, gradle) live and how large they are, plus duplicate node_modules and virtual environments inside the project, with concrete consolidation advice. Read-only.",
		parameters: { root: {
			type: "string",
			description: "Explicit project root override."
		} },
		output: {
			schema: DEPS_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: depsText(value)
			}]
		},
		async execute(args, exec) {
			const resolvedRoot = resolveToolRoot(ctx, args.root, exec);
			const result = await scanDeps({
				projectRoot: resolvedRoot.ok ? resolvedRoot.projectRoot : null,
				budgetMs: 6e3
			});
			return {
				totalDuplicateBytes: result.totalDuplicateBytes,
				duplicates: result.duplicates,
				locations: result.locations,
				suggestions: result.suggestions
			};
		}
	}));
}
// lib/types/tools/draft.js
/**
* The `draft_dir` tool: resolve (and by default create) the project's draft
* folder where every process file of a task belongs.
* @module @deepseek-ai/dsh-disk-guard/tools/draft
*/
const DRAFT_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		draft: {
			type: "string",
			required: true
		},
		relative: {
			type: "string",
			required: true
		},
		exists: {
			type: "boolean",
			required: true
		},
		bytes: {
			type: "number",
			required: true
		},
		files: {
			type: "number",
			required: true
		},
		warning: {
			type: "string",
			required: true
		}
	}
};
/**
* Register the `draft_dir` tool.
* @param ctx - plugin context.
* @param config - plugin config.
*/
function registerDraftTool(ctx, config) {
	ctx.tools.register(defineTool({
		name: "draft_dir",
		description: "Return (and by default create) the current project's draft folder, where all process files of a task go. Call it before starting work and clear the whole folder at the end.",
		parameters: {
			root: {
				type: "string",
				description: "Explicit project root override."
			},
			create: {
				type: "boolean",
				description: "Default true: create the folder when it does not exist yet."
			}
		},
		output: {
			schema: DRAFT_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: [
					"ok=true",
					`draft: ${value.draft}`,
					`exists: ${value.exists ? "true" : "false"}`,
					`size: ${humanSize(value.bytes)}（${value.files} 个文件）`,
					...value.warning === "" ? [] : [`警告: ${value.warning}`],
					"",
					"规矩：本轮所有过程文件（临时脚本、测试截图、转储、半成品、日志）都放这里。",
					"收尾时整目录清空即可，不用逐个判断；确认成果没问题再清。"
				].join("\n")
			}]
		},
		async execute(args, exec) {
			const projectRoot = requireRoot(ctx, args.root, exec);
			const values = resolveConfig(config);
			const temp = tempName(values.tempDir);
			const fallbackDraft = draftName("", temp);
			const draft = draftDir(projectRoot, draftName(values.draftDir, temp));
			if (!draft.ok) throw new ToolContextUnavailableError(draft.error);
			if (args.create !== false) ensureDir(draft.dir);
			const present = exists(draft.dir);
			const measured = present ? await measure(draft.dir, { deadline: Date.now() + 2e3 }) : {
				bytes: 0,
				files: 0
			};
			const warnings = [];
			if (tempDirFellBack(values.tempDir)) warnings.push(`配置的 tempDir「${values.tempDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${temp}。`);
			if (draftDirFellBack(values.draftDir)) warnings.push(`配置的 draftDir「${values.draftDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${fallbackDraft}。`);
			const warning = warnings.join(" ");
			return {
				draft: draft.dir,
				relative: draft.relative,
				exists: present,
				bytes: measured.bytes,
				files: measured.files,
				warning
			};
		}
	}));
}
// lib/types/tools/fs-info.js
/**
* The four read-only path tools: `project_root`, `tmp_layout`, `check_path`,
* and `temp_env`.
* @module @deepseek-ai/dsh-disk-guard/tools/fs-info
*/
const LAYOUT_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		projectRoot: {
			type: "string",
			required: true
		},
		layout: {
			type: "object",
			required: true,
			additionalProperties: false,
			properties: {
				tmp: {
					type: "string",
					required: true
				},
				tests: {
					type: "string",
					required: true
				},
				scripts: {
					type: "string",
					required: true
				},
				cache: {
					type: "string",
					required: true
				},
				out: {
					type: "string",
					required: true
				}
			}
		}
	}
};
const CHECK_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		allowed: {
			type: "boolean",
			required: true
		},
		path: {
			type: "string",
			required: true
		},
		projectRoot: {
			required: true,
			oneOf: [{ type: "string" }, { type: "null" }]
		},
		reasons: {
			type: "array",
			required: true,
			items: { type: "string" }
		}
	}
};
const TEMP_ENV_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		projectRoot: {
			type: "string",
			required: true
		},
		shell: {
			type: "string",
			required: true
		},
		env: {
			type: "json",
			required: true
		},
		script: {
			type: "string",
			required: true
		}
	}
};
/**
* Render the `check_path` verdict as text.
* @param value - the verdict.
* @param temp - the project's Temp directory.
* @returns the report text.
*/
function checkPathText(value, temp) {
	const lines = [
		"ok=true",
		`allowed=${value.allowed ? "true" : "false"}`,
		`path: ${value.path}`,
		`projectRoot: ${value.projectRoot ?? ""}`,
		...value.reasons.map((reason) => `reason: ${reason}`)
	];
	if (!value.allowed) lines.push(`改写到 ${temp}/{tests,scripts,cache,out}；不要重试同一路径。`);
	return lines.join("\n");
}
/**
* Register `project_root`, `tmp_layout`, `check_path`, and `temp_env`.
* @param ctx - plugin context.
* @param config - plugin config.
*/
function registerFsInfoTools(ctx, config) {
	ctx.tools.register(defineTool({
		name: "project_root",
		description: "Resolve the current session working directory as the project root together with the recommended scratch layout (tempDir, default Temp). Pass root only for a directory the user explicitly chose; do not guess a root from cwd, the plugin directory, or a git repository.",
		parameters: { root: {
			type: "string",
			description: "Explicit project root override; only for a directory the user explicitly chose."
		} },
		output: {
			schema: LAYOUT_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: `ok=true\n${layoutText(value.projectRoot, value.layout)}`
			}]
		},
		execute(args, exec) {
			const projectRoot = requireRoot(ctx, args.root, exec);
			return Promise.resolve({
				projectRoot,
				layout: tmpLayout(projectRoot, tempName(resolveConfig(config).tempDir))
			});
		}
	}));
	ctx.tools.register(defineTool({
		name: "tmp_layout",
		description: "Return the recommended project scratch layout <project>/<tempDir>/{tests,scripts,cache,out}; tempDir defaults to Temp. Creates nothing.",
		parameters: { root: {
			type: "string",
			description: "Explicit project root override."
		} },
		output: {
			schema: LAYOUT_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: `ok=true\n${layoutText(value.projectRoot, value.layout)}\n\n按需创建这些目录；一次性文件放 ${tempName(resolveConfig(config).tempDir)}，正式源码留在项目树里。`
			}]
		},
		execute(args, exec) {
			const projectRoot = requireRoot(ctx, args.root, exec);
			return Promise.resolve({
				projectRoot,
				layout: tmpLayout(projectRoot, tempName(resolveConfig(config).tempDir))
			});
		}
	}));
	ctx.tools.register(defineTool({
		name: "check_path",
		description: "Classify one write destination. Read allowed, not ok: ok=true only means the classification succeeded. Relative paths resolve against the project root, never the plugin process cwd. When allowed=false, write into the project scratch directory (tempDir, default Temp) instead.",
		parameters: {
			path: {
				type: "string",
				required: true,
				description: "Destination path to classify."
			},
			root: {
				type: "string",
				description: "Explicit project root override."
			},
			explicit: {
				type: "boolean",
				description: "True only when the user named this absolute path in the current turn; desktop, downloads, documents, and system temp stay blocked."
			}
		},
		output: {
			schema: CHECK_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: checkPathText(value, value.projectRoot === null ? `<project>/${tempName(resolveConfig(config).tempDir)}` : tmpLayout(value.projectRoot, tempName(resolveConfig(config).tempDir)).tmp)
			}]
		},
		execute(args, exec) {
			if (args.path.trim() === "") throw new ToolArgsError(["path must be a non-empty string"]);
			const projectRoot = requireRoot(ctx, args.root, exec);
			const values = resolveConfig(config);
			const result = classify(args.path, projectRoot, {
				explicit: args.explicit === true,
				extraRoots: pathList(values.extraAllowed)
			});
			return Promise.resolve({
				allowed: result.allowed,
				path: result.path,
				projectRoot: result.projectRoot,
				reasons: result.reasons
			});
		}
	}));
	ctx.tools.register(defineTool({
		name: "temp_env",
		description: "Render shell assignments that point TMP, TEMP, and the common tool caches into the project scratch directory (tempDir, default Temp). Dialects: powershell, cmd, bash, json.",
		parameters: {
			root: {
				type: "string",
				description: "Explicit project root override."
			},
			shell: {
				type: "string",
				enum: [
					"powershell",
					"cmd",
					"bash",
					"json"
				],
				description: "Script dialect; defaults to powershell on Windows and bash elsewhere."
			}
		},
		output: {
			schema: TEMP_ENV_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: `ok=true\nshell: ${value.shell}\n\n${value.script}`
			}]
		},
		execute(args, exec) {
			const projectRoot = requireRoot(ctx, args.root, exec);
			const mapping = envAssignments({
				projectRoot,
				tempDir: tempName(resolveConfig(config).tempDir)
			});
			const shell = args.shell ?? defaultShell();
			const script = formatEnv(mapping, shell);
			return Promise.resolve({
				projectRoot,
				shell,
				env: mapping,
				script
			});
		}
	}));
}
// lib/types/tools/health.js
/**
* The `health` tool: list the largest hidden directories for the user to
* review. Read-only; the successful run records `lastHealthAt`.
* @module @deepseek-ai/dsh-disk-guard/tools/health
*/
const HEALTH_ENTRY_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		path: {
			type: "string",
			required: true
		},
		label: {
			type: "string",
			required: true
		},
		note: {
			type: "string",
			required: true
		},
		bytes: {
			type: "number",
			required: true
		},
		partial: {
			type: "boolean",
			required: true
		}
	}
};
const TRASH_USAGE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		root: {
			type: "string",
			required: true
		},
		bytes: {
			type: "number",
			required: true
		},
		text: {
			type: "string",
			required: true
		}
	}
};
const TRASH_PRUNED_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		batches: {
			type: "number",
			required: true
		},
		bytes: {
			type: "number",
			required: true
		},
		freed: {
			type: "string",
			required: true
		}
	}
};
const HEALTH_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		scope: {
			type: "string",
			required: true
		},
		minSizeMB: {
			type: "number",
			required: true
		},
		totalBytes: {
			type: "number",
			required: true
		},
		scanned: {
			type: "number",
			required: true
		},
		truncated: {
			type: "boolean",
			required: true
		},
		entries: {
			type: "array",
			required: true,
			items: HEALTH_ENTRY_SCHEMA
		},
		trash: {
			...TRASH_USAGE_SCHEMA,
			required: true
		},
		pruned: {
			...TRASH_PRUNED_SCHEMA,
			required: true
		}
	}
};
/**
* Render the health listing as text.
* @param value - the health value.
* @returns the report text.
*/
function healthText(value) {
	const lines = [
		"ok=true",
		`scope: ${value.scope}`,
		`阈值: ≥${value.minSizeMB} MB`,
		`合计: ${humanSize(value.totalBytes)}（列出 ${value.entries.length} 项，命中 ${value.scanned} 项）`,
		`插件兜底回收站: ${value.trash.root}（${value.trash.text}）`
	];
	if (value.pruned.batches > 0) lines.push(`已清理过期兜底回收站批次: ${value.pruned.batches} 个（释放 ${value.pruned.freed}）`);
	lines.push("");
	for (const item of value.entries) {
		lines.push(`- ${humanSize(item.bytes)}  ${item.label}  ${item.path}`);
		if (item.note !== "") lines.push(`    ${item.note}`);
	}
	if (value.entries.length === 0) lines.push("（没有超过阈值的目录，磁盘挺干净）");
	if (value.truncated) lines.push("（还有更多，调大 top 或缩小 scope 再看）");
	lines.push("", "这是体检清单：把清单交给用户确认，别自己动手删。用户点头后用 trash 工具。");
	return lines.join("\n");
}
/**
* Register the `health` tool.
* @param ctx - plugin context.
* @param config - plugin config.
*/
function registerHealthTool(ctx, config) {
	ctx.tools.register(defineTool({
		name: "health",
		description: "Hidden-directory health check: list the large directories (inside the project, home caches, DSH home data) sorted by size. Read-only for user data; the only removal is the plugin's own fallback-trash batches older than trashRetentionDays. Hand the listing to the user for confirmation.",
		parameters: {
			root: {
				type: "string",
				description: "Explicit project root override."
			},
			scope: {
				type: "string",
				enum: [
					"project",
					"home",
					"app",
					"all"
				],
				description: "Default all: inside the project, home caches, and the DSH home data directories."
			},
			top: {
				type: "number",
				description: "How many entries to list; default 15, at most 50."
			},
			minSizeMB: {
				type: "number",
				description: "Only report directories at or above this size in MB; default from config (100)."
			}
		},
		output: {
			schema: HEALTH_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: healthText(value)
			}]
		},
		async execute(args, exec) {
			const requested = args.scope ?? "all";
			const resolvedRoot = resolveToolRoot(ctx, args.root, exec);
			const projectRoot = resolvedRoot.ok ? resolvedRoot.projectRoot : null;
			const values = resolveConfig(config);
			const minSizeMB = args.minSizeMB ?? clampNumber(values.healthMinMB, 100, 0, 1e6);
			const result = await scanHealth({
				projectRoot,
				scope: requested,
				top: args.top,
				minSizeMB,
				budgetMs: 8e3,
				trashRoot: trashRootOverride(values.trashDir)
			});
			const pruned = await pruneFallbackTrash(trashRootOverride(values.trashDir), clampNumber(values.trashRetentionDays, 30, 0, 3650));
			writeState({ lastHealthAt: Date.now() });
			return {
				scope: requested,
				minSizeMB: result.minSizeMB,
				totalBytes: result.totalBytes,
				scanned: result.scanned,
				truncated: result.truncated,
				entries: result.entries,
				trash: result.trash,
				pruned
			};
		}
	}));
}
// lib/types/tools/sweep.js
/**
* The `sweep` tool: list cleanup candidates for the end-of-task pass, and move
* the user-approved ones to the trash.
* @module @deepseek-ai/dsh-disk-guard/tools/sweep
*/
const SWEEP_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		applied: {
			type: "boolean",
			required: true
		},
		draftDir: {
			required: true,
			oneOf: [{ type: "string" }, { type: "null" }]
		},
		totalBytes: {
			type: "number",
			required: true
		},
		truncated: {
			type: "boolean",
			required: true
		},
		items: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					label: {
						type: "string",
						required: true
					},
					kind: {
						type: "string",
						required: true
					},
					safe: {
						type: "boolean",
						required: true
					},
					bytes: {
						type: "number",
						required: true
					},
					files: {
						type: "number",
						required: true
					}
				}
			}
		},
		skipped: {
			type: "number",
			required: true
		},
		notListed: {
			type: "array",
			required: true,
			items: { type: "string" }
		},
		failed: {
			type: "array",
			required: true,
			items: { type: "string" }
		}
	}
};
/**
* Render the sweep listing or its applied result.
* @param value - the sweep value.
* @returns the report text.
*/
function sweepText(value) {
	const lines = [
		"ok=true",
		`draft: ${value.draftDir ?? "(未知)"}`,
		`total: ${humanSize(value.totalBytes)}（${value.items.length} 项）`,
		value.applied ? "mode: 已移入回收站" : "mode: 只列清单（apply=false，什么都没动）",
		""
	];
	for (const item of value.items) lines.push(`- [${item.safe ? "可清" : "需确认"}] ${humanSize(item.bytes)}  ${item.label}  ${item.path}`);
	if (value.items.length === 0) lines.push("（没有找到过程文件）");
	if (value.truncated) lines.push("（结果已截断，先清一批再看）");
	lines.push("");
	lines.push(value.applied ? "都进了回收站，误删可还原。" : "把清单给用户过目；用户点头后用 apply=true，并在 paths 里写上要清的路径（只清点名且仍在清单里的项）。");
	if (value.skipped > 0) lines.push(`跳过 ${value.skipped} 项需要确认的文件（includeUnsafe=true 才清）。`);
	if (value.notListed.length > 0) lines.push(`没动 ${value.notListed.length} 项不在当前清单里的路径：${value.notListed.join("、")}`);
	if (value.failed.length > 0) lines.push(`失败 ${value.failed.length} 项：${value.failed.join("、")}`);
	return lines.join("\n");
}
/**
* Register the `sweep` tool.
* @param ctx - plugin context.
* @param config - plugin config.
*/
function registerSweepTool(ctx, config) {
	ctx.tools.register(defineTool({
		name: "sweep",
		description: "End-of-task cleanup: list the process files of this project (draft folder, whitelisted cache directories, stray logs and temp files). The default lists without touching anything; after the user approves the listing, call with apply=true and name the approved entries in paths, and only those entries move to the trash.",
		parameters: {
			root: {
				type: "string",
				description: "Explicit project root override."
			},
			apply: {
				type: "boolean",
				description: "Default false: list only. True moves the entries named in paths that are still in the listing to the trash; no paths moves nothing."
			},
			paths: {
				type: "array",
				items: { type: "string" },
				description: "Required when apply=true: the entries to clear, copied from the listing."
			},
			include: {
				type: "array",
				items: {
					type: "string",
					enum: [
						"draft",
						"caches",
						"logs"
					]
				},
				description: "Kinds to scan; defaults to all: draft folder, cache directories, stray logs."
			},
			includeUnsafe: {
				type: "boolean",
				description: "Default false: entries marked for confirmation (stray logs) stay unless the user approved them."
			}
		},
		output: {
			schema: SWEEP_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: sweepText(value)
			}]
		},
		async execute(args, exec) {
			const root = requireRoot(ctx, args.root, exec);
			const values = resolveConfig(config);
			const scan = await scanSweep(root, {
				include: Array.isArray(args.include) ? args.include.filter((kind) => SWEEP_KINDS.includes(kind)) : [...SWEEP_KINDS],
				draftName: draftName(values.draftDir, tempName(values.tempDir))
			});
			if (!(args.apply === true)) return {
				applied: false,
				draftDir: scan.draftDir,
				totalBytes: scan.totalBytes,
				truncated: scan.truncated,
				items: scan.items,
				skipped: 0,
				notListed: [],
				failed: []
			};
			const named = (args.paths ?? []).map((item) => item.trim()).filter((item) => item !== "").map((item) => resolvePath(item, root));
			if (named.length === 0) throw new ToolArgsError(["apply=true requires paths: name the entries to clear from the listing; nothing was moved"]);
			const listed = new Map(scan.items.map((item) => [item.path, item]));
			const unique = [...new Set(named)];
			const chosen = unique.map((item) => listed.get(item)).filter((item) => item !== void 0);
			const notListed = unique.filter((item) => !listed.has(item));
			const picked = chosen.filter((item) => item.safe || args.includeUnsafe === true);
			const skipped = chosen.filter((item) => !item.safe && args.includeUnsafe !== true);
			const targets = picked.map((item) => item.path);
			const failed = (targets.length > 0 ? await toTrash(targets.slice(0, 200), { trashRoot: trashRootOverride(values.trashDir) }) : []).filter((item) => !item.ok).map((item) => item.path);
			return {
				applied: true,
				draftDir: scan.draftDir,
				totalBytes: picked.reduce((sum, item) => sum + item.bytes, 0),
				truncated: scan.truncated,
				items: picked,
				skipped: skipped.length,
				notListed,
				failed
			};
		}
	}));
}
// lib/types/tools/trash.js
/**
* The `trash` tool: move files and directories to the system trash, refusing
* anchors such as the home directory, the project root, and the DSH home.
* @module @deepseek-ai/dsh-disk-guard/tools/trash
*/
const TRASH_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		ok: {
			type: "boolean",
			required: true
		},
		dryRun: {
			type: "boolean",
			required: true
		},
		results: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					ok: {
						type: "boolean",
						required: true
					},
					method: {
						type: "string",
						required: true
					},
					destination: {
						type: "string",
						required: true
					},
					error: {
						type: "string",
						required: true
					}
				}
			}
		},
		refused: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					error: {
						type: "string",
						required: true
					}
				}
			}
		}
	}
};
/**
* Filesystem identity of a path (device and inode), so case, Unicode spelling,
* 8.3 short names, and `..` cannot dodge the anchor comparison.
* @param target - absolute path.
* @param follow - whether to follow a final symbolic link.
* @returns the identity key, or null when the path cannot be stat'ed.
*/
function entryKey(target, follow) {
	try {
		const stat = follow ? fs.statSync(target) : fs.lstatSync(target);
		return stat.ino === 0 ? null : `${stat.dev}:${stat.ino}`;
	} catch (error) {
		return null;
	}
}
/**
* Identities of directories that must never be moved to the trash: the home
* directory, the DSH home family, the fallback trash itself, the project root,
* and every ancestor of each.
* @param projectRoot - the session project root, when known.
* @param trashRoot - the configured fallback trash root.
* @returns the guarded identity keys.
*/
function guardedKeys(projectRoot, trashRoot) {
	const keys = /* @__PURE__ */ new Set();
	const home = homeDir();
	const anchors = [
		home,
		path.join(home, ".Trash"),
		...dshHomeRoots(),
		trashRoot,
		projectRoot ?? ""
	];
	for (const anchor of anchors) {
		if (anchor === "") continue;
		let current = resolvePath(anchor);
		for (;;) {
			const key = entryKey(current, true);
			if (key !== null) keys.add(key);
			const parent = path.dirname(current);
			if (parent === current) break;
			current = parent;
		}
	}
	return keys;
}
/**
* Decide whether a target must not be moved to the trash.
* @param target - resolved absolute path.
* @param guarded - guarded identity keys.
* @returns the refusal reason, or null when the target is acceptable.
*/
function refuseTrash(target, guarded) {
	if (target === "") return "empty path";
	const { root } = path.parse(target);
	if (target === root) return "refuse to trash a filesystem root";
	const normalized = target.replace(/[\\/]+$/, "");
	if (/^[A-Za-z]:$/.test(normalized)) return "refuse to trash a drive root";
	if (path.dirname(target) === root) return "refuse to trash a top-level system directory";
	const key = entryKey(target, false);
	if (key !== null && guarded.has(key)) return "refuse to trash the home / project / DSH home / trash directory or one of their parents";
	const home = resolvePath(process.env.USERPROFILE ?? process.env.HOME ?? "");
	if (home !== "" && normalized.toLowerCase() === home.toLowerCase()) return "refuse to trash the home directory";
	return null;
}
/**
* Render the trash outcome as text.
* @param value - the tool value.
* @returns the report text.
*/
function trashText(value) {
	const lines = [
		`ok=${value.ok ? "true" : "false"}`,
		value.dryRun ? "mode: 干跑，什么都没动" : "mode: 已移入回收站",
		""
	];
	for (const item of value.results) {
		const destination = item.destination === "" ? "" : ` → ${item.destination}`;
		const error = item.error === "" ? "" : `  ${item.error}`;
		lines.push(`- ${item.ok ? "ok" : "fail"} ${item.method}  ${item.path}${destination}${error}`);
	}
	for (const item of value.refused) lines.push(`- fail refused  ${item.path}  ${item.error}`);
	if (!value.dryRun && value.ok) lines.push("", "需要还原时去系统回收站（插件兜底目录见设置 trashDir）。");
	return lines.join("\n");
}
/**
* Register the `trash` tool.
* @param ctx - plugin context.
* @param config - plugin config.
*/
function registerTrashTool(ctx, config) {
	ctx.tools.register(defineTool({
		name: "trash",
		description: "Move files or directories to the system trash (Windows Recycle Bin, macOS Trash, Linux XDG trash, and a plugin-owned recoverable folder as the last resort). Never deletes permanently. Use this instead of rm, del, Remove-Item, or git clean.",
		parameters: {
			paths: {
				type: "array",
				items: { type: "string" },
				description: "Paths to move to the trash: absolute, or relative to the project root. At most 200 per call."
			},
			path: {
				type: "string",
				description: "Single-path shorthand for paths: [path]."
			},
			root: {
				type: "string",
				description: "Explicit project root override used to resolve relative paths."
			},
			dryRun: {
				type: "boolean",
				description: "Default false. True reports what would move without touching anything."
			}
		},
		output: {
			schema: TRASH_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: trashText(value)
			}]
		},
		async execute(args, exec) {
			const paths = (Array.isArray(args.paths) ? args.paths : typeof args.path === "string" ? [args.path] : []).map((item) => item.trim()).filter((item) => item !== "");
			if (paths.length === 0) throw new ToolArgsError(["paths is required"]);
			if (paths.length > 200) throw new ToolArgsError([`at most 200 paths per call`]);
			const resolvedRoot = resolveToolRoot(ctx, args.root, exec);
			const projectRoot = resolvedRoot.ok ? resolvedRoot.projectRoot : null;
			const values = resolveConfig(config);
			const guarded = guardedKeys(projectRoot, fallbackTrashRoot(trashRootOverride(values.trashDir)));
			const refused = [];
			const accepted = [];
			for (const item of paths) {
				const target = projectRoot !== null && !path.isAbsolute(item) ? resolvePath(item, projectRoot) : resolvePath(item);
				const reason = refuseTrash(target, guarded);
				if (reason !== null) {
					refused.push({
						path: target,
						error: reason
					});
					continue;
				}
				if (!exists(target)) {
					refused.push({
						path: target,
						error: "nothing to trash (missing or empty)"
					});
					continue;
				}
				accepted.push(target);
			}
			const dryRun = args.dryRun === true;
			const results = await toTrash(accepted, {
				dryRun,
				trashRoot: trashRootOverride(values.trashDir)
			});
			return {
				ok: [...refused, ...results.filter((item) => !item.ok)].length === 0,
				dryRun,
				results: results.map((item) => ({
					path: item.path,
					ok: item.ok,
					method: item.method,
					destination: item.destination,
					error: item.error
				})),
				refused
			};
		}
	}));
}
// lib/types/tools/index.js
/**
* Registers the nine disk-guard tools on a context's tool registry.
* @module @deepseek-ai/dsh-disk-guard/tools
*/
/**
* Register every disk-guard tool. Registrations belong to the plugin fiber and
* are removed when it is disposed.
* @param ctx - plugin context with the tool registry.
* @param config - plugin config.
*/
function registerTools(ctx, config) {
	registerFsInfoTools(ctx, config);
	registerDraftTool(ctx, config);
	registerSweepTool(ctx, config);
	registerTrashTool(ctx, config);
	registerHealthTool(ctx, config);
	registerDepsTool(ctx);
}
// lib/types/index.js
/**
* Disk guard: one plugin that carries the five disk rules and the project
* junk-file discipline of the former EnsoCode plugins `enso.diskdiet` and
* `enso.fileguard`. It registers nine tools, a prompt rule section with a
* per-session path context, a `tools/pre-execute` write/delete guard, and the
* `disk-guard` skill. Opt-in bundle; every default lives in the Config schema.
* @module @deepseek-ai/dsh-disk-guard
*/
/** Cordis plugin name. */
const name = "disk-guard";
/** Services the plugin needs: the tool registry, the prompt, and the session directory. */
const inject = [
	"tools",
	"systemPrompt",
	"workingDirectory"
];
/** Schemastery schema for {@link Config}; volatile fields are live settings. */
const Config = z.object({
	guardWrite: z.boolean().default(true).volatile(),
	guardShell: z.boolean().default(true).volatile(),
	guardDelete: z.boolean().default(true).volatile(),
	deleteAllowTemp: z.boolean().default(true).volatile(),
	deleteAllowRoots: z.string().default("").volatile(),
	draftDir: z.string().default("").volatile(),
	tempDir: z.string().default("Temp").volatile(),
	extraAllowed: z.string().default("").volatile(),
	healthEveryDays: z.number().step(1).min(1).max(365).default(30).volatile(),
	healthMinMB: z.number().min(0).max(1e6).default(100).volatile(),
	trashDir: z.string().default("").volatile(),
	trashRetentionDays: z.number().step(1).min(0).max(3650).default(30).volatile()
});
/**
* Mount the disk guard: tools, interception, prompt contributions, and the skill.
* @param ctx - plugin context.
* @param config - validated plugin config.
*/
function apply(ctx, config) {
	registerTools(ctx, config);
	installIntercept(ctx, config);
	installSkill(ctx);
	ctx.inject(["settings"], (child) => {
		child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
	});
	ctx.systemPrompt.section({
		name: RULES_SECTION_NAME,
		order: RULES_SECTION_ORDER,
		interpolate: false,
		text: () => {
			const values = resolveConfig(config);
			return rulesText(clampNumber(values.healthEveryDays, 30, 1, 365), tempName(values.tempDir));
		},
		replacement: RULES_REPLACEMENT,
		retirement: RULES_RETIREMENT
	});
	ctx.systemPrompt.context({
		name: PATHS_CONTEXT_NAME,
		order: 300,
		required: true,
		interpolate: false,
		text: (assembly) => {
			const session = assembly.session;
			if (session === void 0) return "";
			const values = resolveConfig(config);
			const projectRoot = ctx.workingDirectory.get(session);
			const everyDays = clampNumber(values.healthEveryDays, 30, 1, 365);
			const verdict = checkupDue(Date.now(), everyDays);
			const temp = tempName(values.tempDir);
			const draft = draftDir(projectRoot, draftName(values.draftDir, temp));
			const warnings = [];
			if (tempDirFellBack(values.tempDir)) warnings.push(`tempDir「${values.tempDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${temp}。`);
			if (draftDirFellBack(values.draftDir)) warnings.push(`draftDir「${values.draftDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${draftName(values.draftDir, temp)}。`);
			return pathsContextText({
				projectRoot,
				temp: tmpLayout(projectRoot, temp).tmp,
				draft: draft.ok ? draft.dir : null,
				checkup: verdict.due ? {
					days: verdict.days,
					everyDays
				} : null,
				draftWarning: warnings.length === 0 ? null : warnings.join(" ")
			});
		}
	});
}
export { Config, apply, inject, name };
