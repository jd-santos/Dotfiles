import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { Input, Markdown, matchesKey, replaceControlCharacters, stripTerminalSequences, truncateToWidth, wrapTextWithAnsi, type Component, type Focusable, type TUI } from "@earendil-works/pi-tui";

interface Exchange {
	question: string;
	answer: Markdown;
	receipt?: string;
	failed?: boolean;
}

/** The overlay owns its keyboard input; no key is forwarded to the main agent. */
export class BtwOverlay implements Component, Focusable {
	private input: Input;
	private hasFocus = false;
	private turns: Exchange[] = [];
	private current?: Exchange;
	private scroll = 0;
	private followTail = true;
	private maxScroll = 0;
	private pageSize = 1;
	private closed = false;
	private note = "";
	private showTinyComposer = false;

	constructor(
		private tui: TUI,
		private theme: Theme,
		private submit: (question: string) => void,
		private save: (() => string) | undefined,
		private done: () => void,
	) { this.input = this.composer(); }

	get focused(): boolean { return this.hasFocus; }
	set focused(value: boolean) {
		this.hasFocus = value;
		this.input.focused = value && !this.current;
	}

	private composer(draft = ""): Input {
		const input = new Input({ placeholder: this.turns.length ? "Ask a follow-up" : "Type your question", placeholderStyle: (text) => this.theme.fg("muted", text) });
		if (draft) input.setValue(draft);
		input.focused = this.hasFocus;
		input.onSubmit = (value) => { if (value.trim()) this.submit(value.trim()); };
		return input;
	}

	start(question: string): void {
		if (this.closed) return;
		this.current = { question, answer: new Markdown("Answering…", 0, 0, getMarkdownTheme()) };
		this.input.focused = false;
		this.note = "";
		this.showTinyComposer = false;
		this.followTail = true;
		this.tui.requestRender();
	}

	setText(text: string): void {
		if (this.closed || !this.current) return;
		this.current.answer.setText(text);
		this.tui.requestRender();
	}

	finish(text: string, receipt: string, failed = false): void {
		if (this.closed || !this.current) return;
		this.current.answer.setText(text);
		this.current.receipt = receipt;
		this.current.failed = failed;
		const draft = failed ? this.current.question : "";
		this.turns.push(this.current);
		this.current = undefined;
		this.input = this.composer(draft);
		this.tui.requestRender();
	}

	showNote(message: string): void {
		if (this.closed) return;
		this.note = message;
		this.tui.requestRender();
	}

	close(): void {
		if (this.closed) return;
		this.dispose();
		this.done();
	}

	dispose(): void { this.closed = true; }

	handleInput(data: string): void {
		if (this.closed) return;
		if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) { this.close(); return; }
		if (this.save && this.turns.some((turn) => !turn.failed) && !this.current && matchesKey(data, "ctrl+s")) {
			this.showNote(this.save());
			return;
		}
		if (matchesKey(data, "up")) this.moveScroll(-1);
		else if (matchesKey(data, "down")) this.moveScroll(1);
		else if (matchesKey(data, "pageUp")) this.moveScroll(-this.pageSize);
		else if (matchesKey(data, "pageDown")) this.moveScroll(this.pageSize);
		else if (!this.current) {
			this.showTinyComposer = true;
			this.input.handleInput(data);
		}
		this.tui.requestRender();
	}

	private moveScroll(delta: number): void {
		this.showTinyComposer = false;
		this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll + delta));
		this.followTail = this.scroll === this.maxScroll;
	}

	invalidate(): void {
		this.input.invalidate();
		for (const turn of this.turns) turn.answer.invalidate();
		this.current?.answer.invalidate();
	}

	render(width: number): string[] {
		if (width < 1) return [];
		const rows = this.tui.terminal.rows;
		const limit = Math.min(32, Math.max(1, Math.min(rows, 3), Math.floor(rows * 0.85)));
		const inset = width >= 24 ? "  " : "";
		const inner = width - 2 * inset.length;
		const muted = (text: string) => this.theme.fg("muted", text);
		const title = this.theme.fg("accent", "BTW side chat");
		const exchanges = this.current ? [...this.turns, this.current] : this.turns;
		const body = exchanges.flatMap((turn, index) => {
			const answer = turn.answer.render(inner);
			const receipt = turn.receipt ? wrapTextWithAnsi(`Usage: ${turn.receipt}`, inner).map(muted) : [];
			return [
				...(index > 0 ? [""] : []),
				...wrapTextWithAnsi(`You: ${replaceControlCharacters(stripTerminalSequences(turn.question))}`, inner),
				...(limit <= 2 ? [...receipt, ...answer] : [...answer, ...receipt]),
			];
		});
		if (!exchanges.length) body.push(...wrapTextWithAnsi("Ask without interrupting the main conversation.", inner));
		const canSave = this.save && this.turns.some((turn) => !turn.failed);
		const actions = this.current ? "Esc cancels and closes" : `Enter sends · Esc closes${canSave ? " · Ctrl+S saves session" : ""}`;
		const footer = wrapTextWithAnsi(actions, inner).slice(0, 2).map(muted);
		const note = this.note ? wrapTextWithAnsi(this.note, inner).slice(0, 2).map(muted) : [];
		const hideTinyComposer = limit === 1 && exchanges.length > 0 && !this.showTinyComposer;
		const input = this.current || hideTinyComposer ? [] : this.input.render(inner);
		const top = limit >= 5 ? [title] : [];
		const controls = limit >= 5 ? [...note, ...input, ...footer] : input;
		const controlLines = controls.slice(-Math.max(1, limit - top.length - 1));
		const height = this.pageSize = Math.max(0, limit - top.length - controlLines.length);
		this.maxScroll = Math.max(0, body.length - height);
		this.scroll = this.followTail ? this.maxScroll : Math.min(this.maxScroll, this.scroll);
		const end = Math.min(body.length, this.scroll + height);
		if (top.length && this.maxScroll > 0) top[0] += muted(`  ↑↓ ${this.scroll + 1}–${end}/${body.length}`);
		const content = body.slice(this.scroll, end);
		const fill = this.theme.getBgAnsi("customMessageBg");
		const panel = (text: string) => {
			// Markdown and syntax highlighting can reset the background mid-line.
			const colored = text.replace(/\x1b\[(?:0|49)?m/g, (reset) => reset + fill);
			return this.theme.bg("customMessageBg", colored);
		};
		return [...top, ...content, ...controlLines].slice(0, limit)
			.map((line) => panel(inset + truncateToWidth(line, inner, "…", true) + inset));
	}
}
