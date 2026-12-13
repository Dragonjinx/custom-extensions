/**
 * Screen Capture Extension (formerly Describe Image)
 *
 * Provides a `capture_screen` tool for Hyprland screenshots.
 *
 * Image analysis is NATIVE: the agent is multimodal, so images are viewed
 * by reading the file with the `read` tool — no external vision model,
 * no OpenRouter cost. The old `describe_image` tool (Gemini proxy) was
 * removed for this reason (2026-11).
 *
 * Usage:
 *   The agent calls capture_screen() when it needs to see the screen,
 *   then reads the returned path with `read`.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

export default function (pi: ExtensionAPI) {
	function findWindow(query: string): { x: number; y: number; w: number; h: number; title: string; cls: string } | null {
		try {
			const out = execSync("hyprctl clients -j", { timeout: 5000, encoding: "utf-8" });
			const clients = JSON.parse(out);
			const q = query.toLowerCase();
			for (const c of clients) {
				const title = (c.title || "").toLowerCase();
				const cls = (c.class || "").toLowerCase();
				if (title.includes(q) || cls.includes(q)) {
					const [x, y] = c.at || [0, 0];
					const [w, h] = c.size || [0, 0];
					return { x, y, w, h, title: c.title || "", cls: c.class || "" };
				}
			}
			return null;
		} catch {
			return null;
		}
	}

	function captureWithGrim(geometry: string, outputPath: string): boolean {
		try {
			execSync(`grim -g "${geometry}" "${outputPath}"`, { timeout: 10000 });
			return existsSync(outputPath);
		} catch {
			return false;
		}
	}

	pi.registerTool({
		name: "capture_screen",
		label: "Capture Screen",
		description:
			"Capture a screenshot of the screen, window, or active window. " +
			"Uses hyprshot + grim on Hyprland. Saves to ~/Pictures/Screenshots/ by default. " +
			"Returns the path to the saved image. " +
			"IMPORTANT: after capturing, view the image by reading the path with the read tool — " +
			"the agent is multimodal, no external vision model is needed.",
		parameters: Type.Object({
			mode: Type.Optional(
				Type.Enum({
					output: "output",
					window: "window",
					active: "active",
				}, {
					description:
						'What to capture: "output" (entire monitor), "window" (interactive select), ' +
						'"active" (focused window). Default: "active"',
				}),
			),
			window: Type.Optional(
				Type.String({
					description:
						"Window title or class to search for (e.g. 'obsidian', 'firefox', 'kitty'). " +
						"Searches by both title and class using hyprctl. " +
						"Overrides 'mode' when provided.",
				}),
			),
			path: Type.Optional(
				Type.String({
					description:
						"Full output path for the screenshot. " +
						"Defaults to ~/Pictures/Screenshots/{timestamp}_hyprshot.png",
				}),
			),
		}),

		async execute(_toolCallId, params) {
			const outDir = params.path
				? dirname(resolve(params.path))
				: join(homedir(), "Pictures", "Screenshots");
			const filename = params.path
				? resolve(params.path)
				: `hyprshot_${Date.now()}.png`;
			const filePath = params.path ? resolve(params.path) : join(outDir, filename);

			try {
				mkdirSync(outDir, { recursive: true });
			} catch {
				// dir exists
			}

			// --- Window-by-title mode ---
			if (params.window) {
				const win = findWindow(params.window);
				if (!win) {
					return {
						content: [
							{
								type: "text",
								text:
									`No window found matching "${params.window}". ` +
									"Try a different search term.",
							},
						],
						details: {},
					};
				}

				const geometry = `${win.x},${win.y} ${win.w}x${win.h}`;
				const ok = captureWithGrim(geometry, filePath);
				if (!ok) {
					return {
						content: [
							{
								type: "text",
								text:
									`Failed to capture window "${params.window}" ` +
									`(${win.cls}: ${win.title}). ` +
									"Make sure grim is available.",
							},
						],
						details: {},
					};
				}

				const stat = await import("node:fs").then(m => m.statSync(filePath));
				return {
					content: [
						{
							type: "text",
							text:
								`Screenshot of "${win.cls}" (${win.title}) saved to ${filePath}` +
								` (${(stat.size / 1024).toFixed(0)}KB). ` +
								"Read this path with the read tool to view it.",
						},
					],
					details: {
						screenshotPath: filePath,
						windowClass: win.cls,
						windowTitle: win.title,
						sizeBytes: stat.size,
					},
				};
			}

			// --- Mode-based capture (hyprshot) ---
			const mode = params.mode || "active";
			const args = ["hyprshot", "-m", mode];
			if (mode === "active") {
				args.push("-m", "window");
			}
			args.push("-o", outDir, "-f", filename, "-s");

			try {
				execSync(args.join(" "), { timeout: 10000 });
			} catch (err) {
				if (!existsSync(filePath)) {
					return {
						content: [
							{
								type: "text",
								text:
									`Screenshot failed: ${err instanceof Error ? err.message : String(err)}. ` +
									"Make sure hyprshot is installed.",
							},
						],
						details: {},
					};
				}
			}

			if (!existsSync(filePath)) {
				return {
					content: [
						{
							type: "text",
							text: `Screenshot was not saved to ${filePath}. Try a different mode.`,
						},
					],
					details: {},
				};
			}

			const stat = await import("node:fs").then(m => m.statSync(filePath));
			return {
				content: [
					{
						type: "text",
						text:
							`Screenshot saved to ${filePath} (${(stat.size / 1024).toFixed(0)}KB). ` +
							"Read this path with the read tool to view it.",
					},
				],
				details: {
					screenshotPath: filePath,
					mode,
					sizeBytes: stat.size,
				},
			};
		},
	});

	// Notify on load
	pi.on("session_start", async (_event, ctx) => {
		ctx.ui.notify("capture_screen loaded — images are viewed natively via read (no vision proxy)", "info");
	});
}
