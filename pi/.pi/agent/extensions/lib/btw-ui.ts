import type { Theme } from "@earendil-works/pi-coding-agent";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type TUI } from "@earendil-works/pi-tui";

/** Owns only overlay input. It never forwards Escape or Ctrl+C to the main agent. */
export class BtwOverlay implements Component {
	private markdown: Markdown;
	private finished = false;
	private scroll = 0;
	private receipt = "";
	private pageSize = 1;
	private failed = false;
	private closed = false;

	constructor(
		private tui: TUI,
		private theme: Theme,
		private controller: AbortController,
		private done: () => void,
	) {
		this.markdown = new Markdown("The main agent can keep working.", 0, 0, getMarkdownTheme());
	}

	setText(text: string): void {
		if (this.closed) return;
		this.markdown.setText(text);
		this.tui.requestRender();
	}

	finish(text: string, receipt: string, failed = false): void {
		if (failed) this.scroll = 0;
		this.finished = true;
		this.failed = failed;
		this.receipt = receipt;
		this.setText(text);
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.controller.abort();
		this.done();
	}

	dispose(): void {
		this.closed = true;
		this.controller.abort();
	}

	handleInput(data: string): void {
		if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) { this.close(); return; }
		if (matchesKey(data, "up") || data === "k") this.scroll = Math.max(0, this.scroll - 1);
		if (matchesKey(data, "down") || data === "j") this.scroll++;
		if (matchesKey(data, "pageUp")) this.scroll = Math.max(0, this.scroll - this.pageSize);
		if (matchesKey(data, "pageDown")) this.scroll += this.pageSize;
		if (matchesKey(data, "home")) this.scroll = 0;
		if (matchesKey(data, "end")) this.scroll = Number.MAX_SAFE_INTEGER;
		this.tui.requestRender();
	}

	invalidate(): void { this.markdown.invalidate(); }

	render(width: number): string[] {
		if (width < 1) return [];
		const rows = this.tui.terminal.rows;
		const limit = Math.min(32, Math.max(Math.min(rows, 6), Math.floor(rows * 0.8)));
		const framed = limit >= 6 && width >= 16;
		const inset = framed ? 4 : 0;
		const inner = width - inset;
		const body = [...this.markdown.render(inner)];
		if (this.receipt) {
			body.push("", this.theme.fg("accent", "Usage"), ...wrapTextWithAnsi(this.receipt, inner));
		}
		const height = this.pageSize = Math.max(1, limit - (framed ? 5 : limit >= 2 ? 1 : 0));
		this.scroll = Math.max(0, Math.min(this.scroll, body.length - height));
		const end = Math.min(this.scroll + height, body.length);
		const footer = this.renderFooter(inner, end, body.length);
		const content = body.slice(this.scroll, end);
		if (!framed) return [...content, ...(limit >= 2 ? [footer] : [])].map((line) => truncateToWidth(line, width));
		return this.renderFrame(width, content, footer);
	}

	private renderFooter(width: number, end: number, total: number): string {
		const controls = this.finished ? "Esc close" : "Esc cancel";
		const progress = `↑↓ ${this.scroll + 1}–${end}/${total}`;
		const gap = width - visibleWidth(controls) - visibleWidth(progress);
		if (total <= this.pageSize || gap < 2) return this.theme.fg("muted", controls);
		return this.theme.fg("muted", controls + " ".repeat(gap) + progress);
	}

	private renderFrame(width: number, content: string[], footer: string): string[] {
		const inner = width - 4;
		const label = this.failed ? "Request failed" : this.finished ? "Answer" : "Answering…";
		const border = (text: string) => this.theme.fg("border", text);
		const fit = (text: string) => truncateToWidth(text, inner);
		const row = (text: string) => {
			const line = fit(text);
			return border("│") + " " + line + " ".repeat(inner - visibleWidth(line) + 1) + border("│");
		};
		return [
			border(`╭${"─".repeat(width - 2)}╮`),
			row(this.theme.fg(this.failed ? "error" : "accent", `BTW · ${label}`)),
			...content.map(row),
			border(`├${"─".repeat(width - 2)}┤`),
			row(footer),
			border(`╰${"─".repeat(width - 2)}╯`),
		];
	}
}
