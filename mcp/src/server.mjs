import readline from "node:readline";

const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

/**
 * Lightweight, zero-dependency MCP JSON-RPC 2.0 server over stdio.
 */
export class MCPServer {
  constructor({ name, version, instructions = "" }) {
    this.serverInfo = { name, version };
    this.instructions = instructions;
    this.tools = new Map();
    this.resources = new Map();
    this.prompts = new Map();
  }

  registerTool(tool) {
    if (!tool?.name || typeof tool.handler !== "function") {
      throw new Error(`Invalid tool registration: ${tool?.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  registerTools(tools) {
    for (const tool of tools) {
      this.registerTool(tool);
    }
  }

  registerResource(resource) {
    this.resources.set(resource.uri, resource);
  }

  registerPrompt(prompt) {
    this.prompts.set(prompt.name, prompt);
  }

  listTools() {
    return Array.from(this.tools.values()).map((t) => {
      const def = {
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema || { type: "object", properties: {} },
      };
      if (t.annotations) {
        def.annotations = t.annotations;
      }
      return def;
    });
  }

  listResources() {
    return Array.from(this.resources.values()).map((r) => ({
      uri: r.uri,
      name: r.name,
      description: r.description,
      mimeType: r.mimeType || "application/json",
    }));
  }

  listPrompts() {
    return Array.from(this.prompts.values()).map((p) => ({
      name: p.name,
      description: p.description,
      arguments: p.arguments || [],
    }));
  }

  async handleMessage(message) {
    if (!message || typeof message !== "object") {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request" },
      };
    }

    const { id, method, params } = message;
    const isNotification = id === undefined || id === null;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }

    try {
      let result;

      switch (method) {
        case "initialize": {
          const requested = params?.protocolVersion;
          const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
            ? requested
            : SUPPORTED_PROTOCOL_VERSIONS[0];
          result = {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              ...(this.resources.size > 0 ? { resources: { listChanged: false } } : {}),
              ...(this.prompts.size > 0 ? { prompts: { listChanged: false } } : {}),
            },
            serverInfo: this.serverInfo,
            ...(this.instructions ? { instructions: this.instructions } : {}),
          };
          break;
        }

        case "ping": {
          result = {};
          break;
        }

        case "tools/list": {
          result = { tools: this.listTools() };
          break;
        }

        case "tools/call": {
          const toolName = params?.name;
          const args = params?.arguments || {};
          const tool = this.tools.get(toolName);
          if (!tool) {
            return isNotification
              ? null
              : {
                  jsonrpc: "2.0",
                  id,
                  error: { code: -32602, message: `Unknown tool: ${toolName}` },
                };
          }

          try {
            const output = await tool.handler(args);
            const text =
              typeof output === "string"
                ? output
                : JSON.stringify(output, null, 2);
            result = {
              content: [{ type: "text", text }],
              isError: false,
            };
          } catch (err) {
            result = {
              content: [
                {
                  type: "text",
                  text: err?.message || String(err),
                },
              ],
              isError: true,
            };
          }
          break;
        }

        case "resources/list": {
          result = { resources: this.listResources() };
          break;
        }

        case "resources/read": {
          const uri = params?.uri;
          const resource = this.resources.get(uri);
          if (!resource) {
            return isNotification
              ? null
              : {
                  jsonrpc: "2.0",
                  id,
                  error: { code: -32602, message: `Unknown resource: ${uri}` },
                };
          }
          const data = await resource.handler();
          const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
          result = {
            contents: [
              {
                uri,
                mimeType: resource.mimeType || "application/json",
                text,
              },
            ],
          };
          break;
        }

        case "prompts/list": {
          result = { prompts: this.listPrompts() };
          break;
        }

        case "prompts/get": {
          const name = params?.name;
          const prompt = this.prompts.get(name);
          if (!prompt) {
            return isNotification
              ? null
              : {
                  jsonrpc: "2.0",
                  id,
                  error: { code: -32602, message: `Unknown prompt: ${name}` },
                };
          }
          result = await prompt.handler(params?.arguments || {});
          break;
        }

        default: {
          if (isNotification) return null;
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
          };
        }
      }

      if (isNotification) return null;
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: err?.message || "Internal error",
        },
      };
    }
  }

  startStdio(input = process.stdin, output = process.stdout) {
    const rl = readline.createInterface({
      input,
      crlfDelay: Infinity,
    });

    const writeResponse = (msg) => {
      if (msg) {
        output.write(`${JSON.stringify(msg)}\n`);
      }
    };

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: `Parse error: ${err.message}` },
        });
        return;
      }

      if (Array.isArray(parsed)) {
        Promise.all(parsed.map((item) => this.handleMessage(item)))
          .then((responses) => {
            const nonNull = responses.filter(Boolean);
            if (nonNull.length > 0) {
              writeResponse(nonNull);
            }
          })
          .catch((err) => {
            process.stderr.write(`[openlms-mcp] batch error: ${err.message}\n`);
          });
      } else {
        this.handleMessage(parsed)
          .then(writeResponse)
          .catch((err) => {
            process.stderr.write(`[openlms-mcp] handler error: ${err.message}\n`);
          });
      }
    });

    return rl;
  }
}
