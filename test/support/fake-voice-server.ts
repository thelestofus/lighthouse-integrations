import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const FAKE_MP3 = Buffer.from([0xff, 0xf3, 0x44, 0xc4, 0x00, 0x01, 0x02, 0x03]);

export function chatCompletion(content: string | null): string {
  return JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
}

export interface ReceivedVoiceRequest {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly contentType: string | undefined;
  readonly fields: Record<string, string>;
  readonly file: { readonly name: string; readonly type: string; readonly bytes: Buffer } | undefined;
  readonly json: unknown;
}

type Reply =
  | { readonly status: number; readonly body: string | Buffer; readonly contentType?: string; readonly chunked?: boolean }
  | 'hang';

const DEFAULT_REPLIES: Readonly<Record<string, Reply>> = {
  '/v1/audio/transcriptions': { status: 200, body: JSON.stringify({ text: 'transcribed' }) },
  '/v1/audio/speech': { status: 200, body: FAKE_MP3, contentType: 'audio/mpeg' },
  '/v1/chat/completions': { status: 200, body: chatCompletion(JSON.stringify({ action: 'none', option: null })) },
};

const NOT_FOUND: Reply = { status: 404, body: '{}' };

export class FakeVoiceServer {
  readonly received: ReceivedVoiceRequest[] = [];
  private reply: Reply | undefined;
  private readonly queued: Reply[] = [];

  private constructor(private readonly server: Server) {}

  static async start(): Promise<FakeVoiceServer> {
    let fake: FakeVoiceServer | undefined;
    const server = createServer((request, response) => void fake?.handle(request, response));
    fake = new FakeVoiceServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  respond(reply: Reply): void {
    this.reply = reply;
  }

  respondInOrder(...replies: Reply[]): void {
    this.queued.push(...replies);
  }

  reset(): void {
    this.received.length = 0;
    this.reply = undefined;
    this.queued.length = 0;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const received = await this.parse(request, Buffer.concat(chunks));
    this.received.push(received);
    const reply = this.queued.shift() ?? this.reply ?? DEFAULT_REPLIES[received.path] ?? NOT_FOUND;
    if (reply === 'hang') return;
    response.writeHead(reply.status, { 'Content-Type': reply.contentType ?? 'application/json' });
    if (reply.chunked) response.write(reply.body);
    response.end(reply.chunked ? undefined : reply.body);
  }

  private async parse(request: IncomingMessage, body: Buffer): Promise<ReceivedVoiceRequest> {
    const contentType = request.headers['content-type'];
    const received = {
      path: request.url ?? '',
      authorization: request.headers.authorization,
      contentType,
      fields: {},
      file: undefined,
      json: undefined,
    };
    if (contentType?.startsWith('application/json')) return { ...received, json: JSON.parse(body.toString('utf8')) };
    if (!contentType?.startsWith('multipart/form-data')) return received;
    const form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
    const fields: Record<string, string> = {};
    let file: ReceivedVoiceRequest['file'];
    for (const [name, value] of form.entries()) {
      if (typeof value === 'string') fields[name] = value;
      else file = { name: value.name, type: value.type, bytes: Buffer.from(await value.arrayBuffer()) };
    }
    return { ...received, fields, file };
  }
}
