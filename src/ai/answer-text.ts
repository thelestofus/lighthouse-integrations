const PREFIX = /^\s*\{\s*"answer"\s*:\s*"/;

export class AnswerText {
  private pending = '';
  private started = false;
  private finished = false;

  push(delta: string): string {
    if (this.finished) return '';
    this.pending += delta;
    if (!this.started) {
      const match = PREFIX.exec(this.pending);
      if (!match) {
        if (this.pending.length > 64) this.finished = true;
        return '';
      }
      this.pending = this.pending.slice(match[0].length);
      this.started = true;
    }

    let end = 0;
    while (end < this.pending.length) {
      const char = this.pending[end];
      if (char === '"') {
        this.finished = true;
        break;
      }
      const size = char !== '\\' ? 1 : this.pending[end + 1] === 'u' ? 6 : 2;
      if (end + size > this.pending.length) break;
      end += size;
    }
    const encoded = this.pending.slice(0, end);
    this.pending = this.finished ? '' : this.pending.slice(end);
    try {
      const value: string = JSON.parse('"' + encoded + '"');
      if (!this.finished && /[\uD800-\uDBFF]$/.test(value)) {
        this.pending = value.slice(-1) + this.pending;
        return value.slice(0, -1);
      }
      return value;
    } catch {
      this.finished = true;
      return '';
    }
  }
}
