import { AppError } from '../errors/AppError.mjs';

// MCP over "Streamable HTTP" without sessions: every request is one JSON-RPC 2.0 message
// and the answer is plain JSON. That is enough for tools that answer right away.
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SERVER_INFO = { name: 'campus-events', version: '1.0.0' };

const ERRORS = {
  invalidRequest: { code: -32600, message: 'Invalid JSON-RPC request' },
  methodNotFound: { code: -32601, message: 'Method not found' },
  invalidParams: { code: -32602, message: 'Unknown tool' }
};

const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, error) => ({ jsonrpc: '2.0', id: id ?? null, error });
const text = (value, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }], isError });

function errorDetails(err) {
  return { error: err.message, ...(err.details && { details: err.details }) };
}

export function createMcpController(tools) {
  function initialize(params) {
    // Answer with the version the client asked for when we know it, otherwise with our newest one.
    const asked = params?.protocolVersion;
    return {
      protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
      instructions: 'Campus events of Thomas More. List upcoming or past events and register people for them.'
    };
  }

  // A failing tool (event full, not found) is a normal answer with isError, so the AI can read why and react.
  async function callTool(id, params) {
    const tool = tools.find(params?.name);
    if (!tool) return fail(id, ERRORS.invalidParams);
    try {
      return reply(id, text(await tool.run(params.arguments)));
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      return reply(id, text(errorDetails(err), true));
    }
  }

  async function handle({ id, method, params }) {
    if (method === 'initialize') return reply(id, initialize(params));
    if (method === 'ping') return reply(id, {});
    if (method === 'tools/list') return reply(id, { tools: tools.list() });
    if (method === 'tools/call') return callTool(id, params);
    return fail(id, ERRORS.methodNotFound);
  }

  return {
    async post(req, res) {
      const message = req.body;
      if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        return res.status(400).json(fail(message?.id, ERRORS.invalidRequest));
      }
      // A notification (no id) never gets an answer, only 202 Accepted.
      if (message.id === undefined) return res.status(202).send();
      res.json(await handle(message));
    },

    // We don't push messages from the server to the AI, so there is no stream to open.
    notAllowed(req, res) {
      res.status(405).set('Allow', 'POST').json(fail(null, { code: -32000, message: 'Use POST' }));
    }
  };
}
