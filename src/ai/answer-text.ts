const FIRST_FIELD = /^\s*\{\s*"(answer|speech)"\s*:\s*"/;
const AFTER_SPEECH = /^\s*,\s*"(answer)"\s*:\s*"/;

export class AnswerText {
  private pending = '';
  private state: 'start' | 'speech' | 'separator' | 'answer' | 'done' = 'start';

  constructor(private readonly onSpeech?: (delta: string) => void) {}

  push(delta: string): string {
    if (this.state === 'done') return '';
    this.pending += delta;
    if (this.state === 'start' || this.state === 'separator') {
      const match = (this.state === 'start' ? FIRST_FIELD : AFTER_SPEECH).exec(this.pending);
      if (!match) {
        if (this.pending.length > 64) this.state = 'done';
        return '';
      }
      this.pending = this.pending.slice(match[0].length);
      this.state = match[1] === 'speech' ? 'speech' : 'answer';
    }

    let end = 0;
    while (end < this.pending.length && this.pending[end] !== '"') {
      const size = this.pending[end] !== '\\' ? 1 : this.pending[end + 1] === 'u' ? 6 : 2;
      if (end + size > this.pending.length) break;
      end += size;
    }
    const closed = this.pending[end] === '"';
    let value: string;
    try {
      value = JSON.parse('"' + this.pending.slice(0, end) + '"');
    } catch {
      this.state = 'done';
      return '';
    }
    this.pending = this.pending.slice(end + (closed ? 1 : 0));
    if (!closed && /[\uD800-\uDBFF]$/.test(value)) {
      this.pending = value.slice(-1) + this.pending;
      value = value.slice(0, -1);
    }
    if (this.state === 'speech') {
      if (value) this.onSpeech?.(value);
      if (!closed) return '';
      this.state = 'separator';
      return this.push('');
    }
    if (closed) this.state = 'done';
    return value;
  }
}
