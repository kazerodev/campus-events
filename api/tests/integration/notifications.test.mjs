import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createTestApp, validEvent } from '../helpers/testApp.mjs';

// SSE needs a real open connection, so these tests start the app on a free port and use fetch.
describe('Live notifications (/api/notifications)', () => {
  let server;
  let baseUrl;
  const openStreams = [];

  beforeEach(async () => {
    const { app } = await createTestApp();
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://localhost:${server.address().port}/api`;
  });

  afterEach(async () => {
    openStreams.forEach((controller) => controller.abort());
    openStreams.length = 0;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  // Opens the stream like a browser tab and collects every "data:" message.
  async function openStream() {
    const controller = new AbortController();
    openStreams.push(controller);
    const res = await fetch(`${baseUrl}/notifications`, { signal: controller.signal });
    const messages = [];
    const decoder = new TextDecoder();
    let buffer = '';

    (async () => {
      try {
        for await (const chunk of res.body) {
          buffer += decoder.decode(chunk, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop();
          blocks.filter((b) => b.startsWith('data: ')).forEach((b) => messages.push(JSON.parse(b.slice(6))));
        }
      } catch {
        // aborted at the end of the test
      }
    })();

    return { res, messages };
  }

  const post = (path, body) =>
    fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

  const waitFor = async (check) => {
    for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  };

  it('opens an event stream', async () => {
    const { res } = await openStream();

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
  });

  it('every open browser gets one message when an event is created', async () => {
    const tabA = await openStream();
    const tabB = await openStream();

    const event = await post('/events', validEvent({ title: 'Demo Day' }));
    await waitFor(() => tabA.messages.length && tabB.messages.length);

    const expected = [{ type: 'event.created', data: { id: event.id, title: 'Demo Day' } }];
    assert.deepEqual(tabA.messages, expected);
    assert.deepEqual(tabB.messages, expected);
  });

  it('sends exactly one message per registration and never says who registered', async () => {
    const event = await post('/events', validEvent({ title: 'Demo Day' }));
    const tab = await openStream();

    await post(`/events/${event.id}/registrations`, { name: 'Ada Lovelace', email: 'ada@example.com' });
    await post(`/events/${event.id}/registrations`, { name: 'Ada Lovelace', email: 'ada@example.com' }); // 409, no message
    await waitFor(() => tab.messages.length);
    await new Promise((r) => setTimeout(r, 100));

    assert.deepEqual(tab.messages, [{ type: 'registration.created', data: { eventId: event.id, eventTitle: 'Demo Day' } }]);
    assert.doesNotMatch(JSON.stringify(tab.messages), /Ada|ada@example/);
  });

  it('a registration through the MCP tool also notifies the browsers', async () => {
    await post('/events', validEvent({ title: 'Demo Day' }));
    const tab = await openStream();

    await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'register_for_event', arguments: { event: 'Demo Day', name: 'Ada Lovelace', email: 'ada@example.com' } } });
    await waitFor(() => tab.messages.length);

    assert.equal(tab.messages.length, 1);
    assert.equal(tab.messages[0].type, 'registration.created');
  });
});
