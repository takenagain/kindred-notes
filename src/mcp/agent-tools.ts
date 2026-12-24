// Search by meaning for AI agents. The plugin "Local Vault MCP" runs a server for agents on this computer. These two
// tools are added to that server, so agents find them where they already look. Its access rules decide what they see.

export interface Found {
  path: string;
  title: string;
  score: number;
  heading: string;
  line: number; // from 1
  excerpt: string;
}

export interface Finder {
  search(query: string, limit: number, accept: (path: string) => boolean): Promise<Found[]>;
  related(path: string, limit: number, accept: (path: string) => boolean): Promise<Found[]>;
}

interface FileRef {
  path: string;
}

interface Access {
  getFile(path: string, options: { markdownOnly: boolean }): FileRef | null;
  getFolder(path: string): (FileRef & { isRoot(): boolean }) | null;
  isFileAllowed(file: FileRef): boolean;
}

interface Call {
  id?: unknown;
  method?: unknown;
  params?: { name?: unknown; arguments?: unknown } | null;
}

interface Response {
  writeHead(status: number, ...rest: unknown[]): unknown;
  write(chunk: Uint8Array | string, ...rest: unknown[]): boolean;
  end(chunk?: unknown, ...rest: unknown[]): unknown;
  hasHeader?(name: string): boolean;
  setHeader?(name: string, value: string): unknown;
}

type Handler = (req: { body?: Call }, res: Response) => Promise<void>;

interface Host {
  mcpServer: { handleMcp: Handler };
  vaultAccess: Access;
}

const DENIED = "Access denied or resource not found.";
const LONGEST_QUERY = 500;
const MOST_RESULTS = 50;

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const limitSchema = { type: "integer", minimum: 1, maximum: MOST_RESULTS, default: 10, description: `Number of notes to return (default: 10, max: ${MOST_RESULTS})` };
const answerText =
  "Returns path, title, score (0 to 1), and heading, line and text of the best matching passage per note.";

const TOOLS = [
  {
    name: "semantic_search",
    description:
      "Search the vault by meaning, with a question or a few words. Finds notes that say the same in other words, and exact names too. " +
      `Prefer it over plain-text search when the wording is unknown. ${answerText}`,
    annotations: readOnly,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: LONGEST_QUERY, description: "Question or words, in natural language" },
        folder: { type: "string", description: "Only notes under this folder (e.g. 'Projects')" },
        limit: limitSchema,
      },
      required: ["query"],
    },
  },
  {
    name: "find_related_notes",
    description: `List the notes whose content is most similar to a given note, also when no link connects them. ${answerText}`,
    annotations: readOnly,
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Vault-relative path of the note (e.g. 'Notes/Meeting.md')" }, limit: limitSchema },
      required: ["path"],
    },
  },
];

class Refused extends Error {}

const isFunction = (x: unknown): boolean => typeof x === "function";

function fits(host: unknown): host is Host {
  const h = host as Partial<Host> | null | undefined;
  const access = h?.vaultAccess;
  return isFunction(h?.mcpServer?.handleMcp) && isFunction(access?.getFile) && isFunction(access?.getFolder) && isFunction(access?.isFileAllowed);
}

export class AgentTools {
  private host: Host | undefined;
  private added: Handler | undefined;
  private restore: () => void = () => undefined;

  constructor(
    private readonly finder: Finder,
    private readonly fileAt: (path: string) => FileRef | null,
  ) {}

  // host: the running "Local Vault MCP" plugin. Returns false, and changes nothing, when it is not what we know.
  attach(host: unknown): boolean {
    if (this.host && this.host === host && this.host.mcpServer.handleMcp === this.added) return true;
    this.detach();
    if (!fits(host)) return false;
    const { mcpServer } = host;
    const own = Object.getOwnPropertyDescriptor(mcpServer, "handleMcp"); // usually none: it comes from the class
    const original = mcpServer.handleMcp.bind(mcpServer) as Handler;
    this.added = mcpServer.handleMcp = async (req, res) => {
      const call = req.body;
      const name = call?.params?.name;
      if (call?.method === "tools/call" && TOOLS.some((t) => t.name === name)) return this.answer(host, call, res);
      if (call?.method === "tools/list") addToAnswer(res);
      return original(req, res);
    };
    this.host = host;
    this.restore = () => {
      if (own) Object.defineProperty(mcpServer, "handleMcp", own);
      else delete (mcpServer as Partial<Host["mcpServer"]>).handleMcp;
    };
    return true;
  }

  // Gives the server its own function back.
  detach(): void {
    if (this.host) this.restore();
    this.host = this.added = undefined;
  }

  private async answer(host: Host, call: Call, res: Response): Promise<void> {
    let result: unknown;
    try {
      const found = await this.run(host.vaultAccess, String(call.params!.name), call.params!.arguments);
      result = { content: [{ type: "text", text: JSON.stringify({ results: found }) }] };
    } catch (e) {
      result = { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
    }
    const body = JSON.stringify({ jsonrpc: "2.0", id: call.id ?? null, result });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(body);
  }

  private async run(access: Access, tool: string, input: unknown): Promise<Found[]> {
    const args = (input ?? {}) as { query?: unknown; folder?: unknown; path?: unknown; limit?: unknown };
    const limit = args.limit ?? 10;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MOST_RESULTS) throw new Refused(`"limit" must be a whole number from 1 to ${MOST_RESULTS}.`);
    const accept = (path: string): boolean => {
      const file = this.fileAt(path);
      return file !== null && access.isFileAllowed(file);
    };
    if (tool === "find_related_notes") {
      if (typeof args.path !== "string") throw new Refused('"path" must be the path of a note.');
      const file = access.getFile(args.path, { markdownOnly: true });
      if (!file || !access.isFileAllowed(file)) throw new Refused(DENIED);
      return this.finder.related(file.path, limit, accept);
    }
    const { query, folder } = args;
    if (typeof query !== "string" || query.trim() === "" || query.length > LONGEST_QUERY) throw new Refused(`"query" must be a text of 1 to ${LONGEST_QUERY} characters.`);
    if (folder !== undefined && typeof folder !== "string") throw new Refused('"folder" must be the path of a folder.');
    let inside = "";
    if (folder) {
      const scope = access.getFolder(folder);
      if (!scope) throw new Refused(DENIED);
      inside = scope.isRoot() ? "" : `${scope.path}/`;
    }
    return this.finder.search(query, limit, (path) => path.startsWith(inside) && accept(path));
  }
}

// Holds the server's answer back until it is complete, adds the tools to its list and sends it.
function addToAnswer(res: Response): void {
  const send = { writeHead: res.writeHead.bind(res), write: res.write.bind(res), end: res.end.bind(res) };
  const chunks: Uint8Array[] = [];
  let head: unknown[] | undefined;
  const keep = (chunk: unknown): void => {
    if (typeof chunk === "string") chunks.push(new TextEncoder().encode(chunk));
    else if (chunk instanceof Uint8Array) chunks.push(chunk);
  };
  res.writeHead = (...args: unknown[]) => {
    head = args;
    return res;
  };
  res.write = (chunk, ...rest) => {
    keep(chunk);
    (rest.find(isFunction) as (() => void) | undefined)?.();
    return true;
  };
  res.end = (...args: unknown[]) => {
    keep(args[0]);
    Object.assign(res, send);
    const text = chunks.map((c, i) => decoder.decode(c, { stream: i < chunks.length - 1 })).join("");
    const body = new TextEncoder().encode(withTools(text));
    if (res.hasHeader?.("Content-Length")) res.setHeader?.("Content-Length", String(body.length));
    if (head) {
      const headers = head[head.length - 1];
      if (typeof headers === "object" && headers !== null && !Array.isArray(headers)) {
        const length = Object.keys(headers).find((h) => h.toLowerCase() === "content-length");
        if (length) head[head.length - 1] = { ...headers, [length]: String(body.length) };
      }
      send.writeHead(...(head as [number]));
    }
    return send.end(body, args.find(isFunction));
  };
}

const decoder = new TextDecoder();

// The answer is one JSON text, or a stream of events with one in every "data:" line.
function withTools(text: string): string {
  return addTools(text) ?? text.replace(/^(data: ?)(.+)$/gm, (line, head: string, json: string) => head + (addTools(json) ?? line.slice(head.length)));
}

// Undefined if this is not a list of tools.
function addTools(json: string): string | undefined {
  try {
    const answer = JSON.parse(json) as { result?: { tools?: unknown[] } };
    if (!Array.isArray(answer.result?.tools)) return undefined;
    answer.result.tools.push(...TOOLS);
    return JSON.stringify(answer);
  } catch {
    return undefined;
  }
}
