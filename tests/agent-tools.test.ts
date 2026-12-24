import { beforeEach, describe, expect, test } from "vitest";
import { AgentTools, type Finder } from "../src/mcp/agent-tools";

// What Node's response object does here: headers, some writes, one end.
class FakeResponse {
  status = 0;
  headers: Record<string, unknown> = {};
  body = "";
  ended = false;
  writeHead(status: number, headers: Record<string, unknown> = {}): this {
    this.status = status;
    this.headers = { ...this.headers, ...headers };
    return this;
  }
  setHeader(name: string, value: string): void {
    this.headers[name.toLowerCase()] = value;
  }
  hasHeader(name: string): boolean {
    return name.toLowerCase() in this.headers;
  }
  write(chunk: Uint8Array | string): boolean {
    this.body += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    return true;
  }
  end(chunk?: Uint8Array | string): this {
    if (chunk) this.write(chunk);
    this.ended = true;
    return this;
  }
  json(): any {
    return JSON.parse(this.body);
  }
}

const own = [{ name: "read_note" }];

class FakeServer {
  calls: unknown[] = [];
  pieces = false;
  async handleMcp(req: { body: any }, res: FakeResponse): Promise<void> {
    this.calls.push(req.body.method);
    const answer = new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: req.body.id, result: req.body.method === "tools/list" ? { tools: own } : { ok: true } }));
    res.writeHead(200, { "content-type": "application/json", "Content-Length": String(answer.length) });
    if (this.pieces) {
      res.write(answer.slice(0, 20));
      res.write(answer.slice(20));
      res.end();
    } else res.end(answer);
  }
}

const allowed = (path: string) => !path.startsWith("Secret/");
const access = {
  getFile: (path: string) => (allowed(path) && path.endsWith(".md") ? { path } : null),
  getFolder: (path: string) => (allowed(`${path}/`) ? { path, isRoot: () => path === "/" } : null),
  isFileAllowed: (file: { path: string }) => allowed(file.path),
};

let server: FakeServer;
let host: { mcpServer: FakeServer; vaultAccess: typeof access };
let tools: AgentTools;
let asked: unknown[];

const finder: Finder = {
  search: async (query, limit, accept) => {
    asked.push(["search", query, limit]);
    return ["a/One.md", "Secret/Two.md", "b/Three.md"].filter(accept).map((path) => ({ path, title: path, score: 0.7, heading: "H", line: 3, excerpt: `text of ${path}` }));
  },
  related: async (path, limit, accept) => {
    asked.push(["related", path, limit]);
    return ["Secret/Two.md", "b/Three.md"].filter(accept).map((p) => ({ path: p, title: p, score: 0.5, heading: "", line: 1, excerpt: "x" }));
  },
};

async function call(method: string, params?: unknown): Promise<FakeResponse> {
  const res = new FakeResponse();
  await host.mcpServer.handleMcp({ body: { jsonrpc: "2.0", id: 7, method, params } }, res);
  return res;
}
const callTool = async (name: string, args: unknown): Promise<any> => {
  const { result } = (await call("tools/call", { name, arguments: args })).json();
  return { ...result, value: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
};

beforeEach(() => {
  asked = [];
  server = new FakeServer();
  host = { mcpServer: server, vaultAccess: access };
  tools = new AgentTools(finder, (path) => ({ path }));
});

describe("connecting", () => {
  test("adds the two tools to the list of the server, with the right length", async () => {
    expect(tools.attach(host)).toBe(true);
    for (const pieces of [false, true]) {
      server.pieces = pieces;
      const res = await call("tools/list");
      expect(res.json().result.tools.map((t: { name: string }) => t.name)).toEqual(["read_note", "semantic_search", "find_related_notes"]);
      expect(res.headers["Content-Length"]).toBe(String(new TextEncoder().encode(res.body).length));
      expect(res.ended).toBe(true);
    }
  });

  test("everything else goes to the server as before", async () => {
    tools.attach(host);
    expect((await call("initialize")).json().result).toEqual({ ok: true });
    expect((await call("tools/call", { name: "read_note" })).json().result).toEqual({ ok: true });
    expect(server.calls).toEqual(["initialize", "tools/call"]);
  });

  test("leaves the server as it was when it is switched off", async () => {
    tools.attach(host);
    tools.detach();
    expect((await call("tools/list")).json().result.tools).toEqual(own);
    expect(Object.keys(server)).not.toContain("handleMcp");
  });

  test("a server that keeps its function on the object itself gets it back", async () => {
    const itsOwn = server.handleMcp.bind(server);
    server.handleMcp = itsOwn;
    tools.attach(host);
    expect((await call("tools/list")).json().result.tools).toHaveLength(3);
    tools.detach();
    expect(server.handleMcp).toBe(itsOwn);
  });

  test("the length is right too when the server set it before", async () => {
    const itsOwn = server.handleMcp.bind(server);
    server.handleMcp = (req, res) => {
      const { writeHead } = res;
      res.setHeader("Content-Length", "66");
      res.writeHead = (status) => writeHead.call(res, status);
      return itsOwn(req, res);
    };
    tools.attach(host);
    const res = await call("tools/list");
    expect(res.headers["content-length"]).toBe(String(new TextEncoder().encode(res.body).length));
  });

  test("a plugin that does not fit is left alone", () => {
    for (const other of [undefined, null, {}, { mcpServer: {} }, { mcpServer: server }, { mcpServer: server, vaultAccess: { getFile: access.getFile } }]) {
      expect(tools.attach(other)).toBe(false);
    }
    expect(Object.keys(server)).not.toContain("handleMcp");
  });

  test("an answer that is not JSON passes unchanged", async () => {
    server.handleMcp = async (_req, res) => void res.writeHead(500, {}).end("broken");
    tools.attach(host);
    const res = await call("tools/list");
    expect([res.status, res.body]).toEqual([500, "broken"]);
  });

  test("a new server of the same plugin gets the tools at the next look", async () => {
    tools.attach(host);
    host.mcpServer = new FakeServer();
    expect((await call("tools/list")).json().result.tools).toEqual(own);
    expect(tools.attach(host)).toBe(true);
    expect((await call("tools/list")).json().result.tools).toHaveLength(3);
  });

  test("an answer that comes as events gets the tools too", async () => {
    server.handleMcp = async (req, res) => {
      const answer = JSON.stringify({ jsonrpc: "2.0", id: req.body.id, result: { tools: own } });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: message\ndata: ${answer}\n\n`);
      res.end();
    };
    tools.attach(host);
    const { body } = await call("tools/list");
    const [first, data, ...rest] = body.split("\n");
    expect([first, ...rest]).toEqual(["event: message", "", ""]);
    expect(JSON.parse(data!.slice(6)).result.tools).toHaveLength(3);
  });

  test("connecting twice adds the tools once", async () => {
    tools.attach(host);
    tools.attach(host);
    expect((await call("tools/list")).json().result.tools).toHaveLength(3);
  });
});

describe("the tools", () => {
  beforeEach(() => void tools.attach(host));

  test("search gives path, title, score, line and text, and never a blocked note", async () => {
    const { value } = await callTool("semantic_search", { query: "bread" });
    expect(value.results.map((r: { path: string }) => r.path)).toEqual(["a/One.md", "b/Three.md"]);
    expect(value.results[0]).toEqual({ path: "a/One.md", title: "a/One.md", score: 0.7, heading: "H", line: 3, excerpt: "text of a/One.md" });
    expect(asked).toEqual([["search", "bread", 10]]);
  });

  test("search in one folder", async () => {
    const { value } = await callTool("semantic_search", { query: "bread", folder: "b", limit: 5 });
    expect(value.results.map((r: { path: string }) => r.path)).toEqual(["b/Three.md"]);
    expect(asked).toEqual([["search", "bread", 5]]);
  });

  test("a note that the server finds but does not allow is refused", async () => {
    host.vaultAccess = { ...access, getFile: (path: string) => ({ path }) };
    tools.attach(host);
    const { isError, value } = await callTool("find_related_notes", { path: "Secret/Two.md" });
    expect([isError, value]).toEqual([true, "Access denied or resource not found."]);
    expect(asked).toEqual([]);
  });

  test("a blocked folder or note is refused like the server does it", async () => {
    for (const [name, args] of [["semantic_search", { query: "x", folder: "Secret" }], ["find_related_notes", { path: "Secret/Two.md" }]] as const) {
      const result = await callTool(name, args);
      expect(result.isError).toBe(true);
      expect(result.value).toBe("Access denied or resource not found.");
    }
    expect(asked).toEqual([]);
  });

  test("related notes", async () => {
    const { value } = await callTool("find_related_notes", { path: "a/One.md", limit: 3 });
    expect(value.results.map((r: { path: string }) => r.path)).toEqual(["b/Three.md"]);
    expect(asked).toEqual([["related", "a/One.md", 3]]);
  });

  test.each([
    ["semantic_search", {}], ["semantic_search", { query: "" }], ["semantic_search", { query: "x".repeat(501) }], ["semantic_search", { query: 5 }],
    ["semantic_search", { query: "x", limit: 0 }], ["semantic_search", { query: "x", limit: 51 }], ["semantic_search", { query: "x", folder: 3 }],
    ["find_related_notes", {}], ["find_related_notes", { path: 1 }], ["find_related_notes", null],
  ])("%s refuses %j", async (name, args) => {
    const result = await callTool(name, args);
    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
  });

  test("an error inside becomes an answer, not a hanging request", async () => {
    finder.search = async () => {
      throw new Error("The model file is missing.");
    };
    const result = await callTool("semantic_search", { query: "x" });
    expect(result).toMatchObject({ isError: true, value: "The model file is missing." });
  });
});
