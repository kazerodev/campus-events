import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createTestApp, validEvent } from '../helpers/testApp.mjs';

const inDays = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

describe('MCP server (/api/mcp)', () => {
  let app;
  let nextId = 1;

  const rpc = (method, params) => request(app).post('/api/mcp').send({ jsonrpc: '2.0', id: nextId++, method, params });

  // Tool answers are text, the API puts JSON in that text.
  async function callTool(name, args) {
    const res = await rpc('tools/call', { name, arguments: args });
    assert.equal(res.status, 200);
    return { isError: res.body.result.isError, data: JSON.parse(res.body.result.content[0].text) };
  }

  beforeEach(async () => {
    ({ app } = await createTestApp());
    await request(app).post('/api/events').send(validEvent({ title: 'Old Hackathon', startsAt: inDays(-10) }));
    await request(app).post('/api/events').send(validEvent({ title: 'Older Meetup', startsAt: inDays(-30) }));
    await request(app).post('/api/events').send(validEvent({ title: 'Backend Bootcamp', startsAt: inDays(2), capacity: 1 }));
    await request(app).post('/api/events').send(validEvent({ title: 'Design Sprint', startsAt: inDays(9) }));
  });

  it('initialize answers with the protocol version, tools capability and server info', async () => {
    const res = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });

    assert.equal(res.status, 200);
    assert.equal(res.body.jsonrpc, '2.0');
    assert.equal(res.body.result.protocolVersion, '2025-06-18');
    assert.deepEqual(res.body.result.capabilities, { tools: {} });
    assert.equal(res.body.result.serverInfo.name, 'campus-events');
  });

  it('a notification gets 202 and no body', async () => {
    const res = await request(app).post('/api/mcp').send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    assert.equal(res.status, 202);
    assert.equal(res.text, '');
  });

  it('tools/list returns the three tools with a JSON schema', async () => {
    const res = await rpc('tools/list');

    const names = res.body.result.tools.map((tool) => tool.name);
    assert.deepEqual(names, ['list_upcoming_events', 'list_past_events', 'register_for_event']);
    const register = res.body.result.tools[2];
    assert.equal(register.inputSchema.type, 'object');
    assert.deepEqual([...register.inputSchema.required].sort(), ['email', 'event', 'name']);
  });

  it('list_upcoming_events returns only future events, soonest first', async () => {
    const { isError, data } = await callTool('list_upcoming_events', {});

    assert.equal(isError, false);
    assert.deepEqual(data.map((e) => e.title), ['Backend Bootcamp', 'Design Sprint']);
  });

  it('list_past_events returns only past events, most recent first', async () => {
    const { data } = await callTool('list_past_events', {});

    assert.deepEqual(data.map((e) => e.title), ['Old Hackathon', 'Older Meetup']);
  });

  it('register_for_event registers a person by (part of) the event title', async () => {
    const { isError, data } = await callTool('register_for_event', { event: 'design', name: 'Ada Lovelace', email: 'Ada@Example.com' });

    assert.equal(isError, false);
    assert.equal(data.event.title, 'Design Sprint');
    assert.equal(data.email, 'ada@example.com');

    const list = await request(app).get(`/api/events/${data.event.id}/registrations`);
    assert.deepEqual(list.body.map((r) => r.name), ['Ada Lovelace']);
  });

  it('register_for_event also accepts the event id', async () => {
    const events = await request(app).get('/api/events');
    const bootcamp = events.body.find((e) => e.title === 'Backend Bootcamp');

    const { data } = await callTool('register_for_event', { event: bootcamp.id, name: 'Grace Hopper', email: 'grace@example.com' });

    assert.equal(data.event.id, bootcamp.id);
  });

  it('register_for_event uses the normal rules: a full event gives an error result', async () => {
    await callTool('register_for_event', { event: 'Backend Bootcamp', name: 'Ada Lovelace', email: 'ada@example.com' });

    const { isError, data } = await callTool('register_for_event', { event: 'Backend Bootcamp', name: 'Alan Turing', email: 'alan@example.com' });

    assert.equal(isError, true);
    assert.equal(data.error, 'Event is full');
  });

  it('register_for_event explains unknown, ambiguous and invalid input', async () => {
    const unknown = await callTool('register_for_event', { event: 'Party', name: 'Ada Lovelace', email: 'ada@example.com' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.data.error, /No event found/);

    const ambiguous = await callTool('register_for_event', { event: 'old', name: 'Ada Lovelace', email: 'ada@example.com' });
    assert.equal(ambiguous.isError, true);
    assert.match(ambiguous.data.error, /More than one event/);

    const invalid = await callTool('register_for_event', { event: 'Design Sprint', name: 'A', email: 'nope' });
    assert.equal(invalid.isError, true);
    assert.deepEqual(invalid.data.details.map((d) => d.field).sort(), ['email', 'name']);
  });

  it('returns JSON-RPC errors for an unknown tool, an unknown method and a bad message', async () => {
    const tool = await rpc('tools/call', { name: 'delete_everything', arguments: {} });
    assert.equal(tool.body.error.code, -32602);

    const method = await rpc('resources/list');
    assert.equal(method.body.error.code, -32601);

    const bad = await request(app).post('/api/mcp').send({ hello: 'world' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, -32600);
  });

  it('GET /api/mcp returns 405 because the server never streams to the client', async () => {
    const res = await request(app).get('/api/mcp');

    assert.equal(res.status, 405);
  });
});
