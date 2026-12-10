// Which project files a bash command writes.
//
// Agents often edit through bash rather than Pi's edit and write tools: in the Harbor smoke run
// (eval/README.md) Flint made all 78 of its tool calls with bash, the fix included (Python heredocs
// that open a file for writing, and a `git show ... > file` redirect). The router needs those edits
// to know when real work has started, to count them as progress, and to give the floors the paths.
//
// A heuristic, kept cheap (a few regexes per command) and on the side of "not an edit":
// - writes under /tmp, /dev, /proc and /var/tmp are scratch, as are relative paths when the command
//   starts by cd-ing into one of those (reproduction scripts usually live there);
// - recognised writers: redirects (> and >>), tee, sed -i, perl -i, cp/mv destinations,
//   patch, git apply/am/checkout/restore, and scripts (heredocs, python -c) that open a file for
//   writing or call write_text/write_bytes/shutil.copy/move;
// - paths quoted on the shell line are not seen; an edit whose path the heuristic cannot name still
//   counts as an edit, with no path.

const SCRATCH = /^\/(tmp|dev|proc|var\/tmp)(\/|$)/;
const SCRIPT_WRITE = /\bopen\(\s*([^,()]+?)\s*,\s*['"](?:[wax]|r\+)b?\+?['"]|\.write_(?:text|bytes)\(|\bshutil\.(?:copy\w*|move)\(/;
const OPEN_ARG = /\bopen\(\s*([^,()]+?)\s*,\s*['"](?:[wax]|r\+)b?\+?['"]/g;

export interface ShellWrites {
	/** True when the command changes at least one project (non-scratch) file. */
	edits: boolean;
	/** The project paths it writes, where the heuristic can name them. */
	paths: string[];
}

/** Heredoc bodies out of the shell text, so their contents are not read as shell syntax. */
function splitHeredocs(command: string): { shell: string; bodies: string[] } {
	const lines = command.split("\n");
	const shell: string[] = [];
	const bodies: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		shell.push(lines[i]);
		const m = /<<-?\s*['"]?(\w+)['"]?/.exec(lines[i]);
		if (!m) continue;
		const body: string[] = [];
		for (i++; i < lines.length && lines[i].trim() !== m[1]; i++) body.push(lines[i]);
		bodies.push(body.join("\n"));
	}
	return { shell: shell.join("\n"), bodies };
}

const literal = (arg: string): string | null => {
	const m = /^f?(['"])([^'"]*)\1$/.exec(arg.trim());
	return m ? m[2] : null;
};

export function shellWrites(command: string): ShellWrites {
	const { shell, bodies } = splitHeredocs(command);
	const cwd = /(?:^|[;&|\s])cd\s+([^\s;&|]+)/.exec(shell)?.[1] ?? null;
	const relScratch = cwd !== null && SCRATCH.test(cwd);
	const isScratch = (p: string) => (p.startsWith("/") ? SCRATCH.test(p) : relScratch);

	const paths = new Set<string>();
	let edits = false;
	const wrote = (p: string | null) => {
		if (p === null) {
			if (!relScratch) edits = true; // a write whose target we cannot name, outside scratch
			return;
		}
		if (p === "" || p.startsWith("&") || p === "-" || isScratch(p)) return;
		edits = true;
		paths.add(p.replace(/^\.\//, ""));
	};

	// Scripts: heredoc bodies and quoted strings (python -c "..."), checked before quotes are dropped.
	const quoted = [...shell.matchAll(/(['"])((?:\\.|(?!\1)[^\\])*)\1/gs)].map((m) => m[2]);
	for (const script of [...bodies, ...quoted]) {
		if (!SCRIPT_WRITE.test(script)) continue;
		const vars = new Map([...script.matchAll(/^\s*(\w+)\s*=\s*(f?['"][^'"\n]*['"])\s*$/gm)].map((m) => [m[1], literal(m[2])]));
		let named = false;
		for (const m of script.matchAll(OPEN_ARG)) {
			const arg = m[1].trim();
			const p = literal(arg) ?? (vars.has(arg) ? vars.get(arg)! : null);
			if (p !== null) named = true;
			wrote(p);
		}
		if (!named) wrote(null);
	}

	// Shell syntax, with quoted strings blanked so a sed expression or an echo cannot look like one.
	const bare = shell.replace(/(['"])(?:\\.|(?!\1)[^\\])*\1/gs, "Q");
	for (const m of bare.matchAll(/(?:^|[^\d&<>=])>>?\s*([^\s<>&|;()]+)/g)) wrote(m[1]);
	for (const segment of bare.split(/&&|\|\||[;|\n]/)) {
		const words = segment.trim().split(/\s+/).filter(Boolean);
		const args = (from: number) => words.slice(from).filter((w) => !w.startsWith("-") && w !== "Q" && !w.includes(">"));
		const cmd = words[0] ?? "";
		if (cmd === "tee") args(1).forEach(wrote);
		else if (cmd === "sed" && words.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w))) args(1).forEach(wrote);
		else if (cmd === "perl" && words.some((w) => /^-[a-zA-Z]*i/.test(w))) args(1).forEach(wrote);
		else if ((cmd === "cp" || cmd === "mv") && args(1).length >= 2) wrote(args(1).at(-1)!);
		else if (cmd === "patch" || (cmd === "git" && /^(apply|am|checkout|restore)$/.test(words[1] ?? ""))) {
			const files = cmd === "git" && words.includes("--") ? words.slice(words.indexOf("--") + 1) : [];
			if (files.length) files.forEach(wrote);
			else wrote(null);
		}
	}
	return { edits, paths: [...paths] };
}
