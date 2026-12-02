import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ToastStack from '../src/components/ToastStack.vue';

// Fake EventSource: the test plays the server and sends the messages itself.
class FakeEventSource {
  static last;
  constructor(url) {
    this.url = url;
    this.closed = false;
    FakeEventSource.last = this;
  }
  send(notification) {
    this.onmessage({ data: JSON.stringify(notification) });
  }
  close() {
    this.closed = true;
  }
}

const mountStack = () => mount(ToastStack, { global: { stubs: { RouterLink: RouterLinkStub } } });

describe('ToastStack', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('listens to /api/notifications and stops when it is removed', () => {
    const wrapper = mountStack();
    expect(FakeEventSource.last.url).toBe('/api/notifications');

    wrapper.unmount();
    expect(FakeEventSource.last.closed).toBe(true);
  });

  it('shows a toast for a new event, linking to it', async () => {
    const wrapper = mountStack();

    FakeEventSource.last.send({ type: 'event.created', data: { id: 4, title: 'Demo Day' } });
    await flushPromises();

    expect(wrapper.text()).toContain('New event: Demo Day');
    expect(wrapper.findComponent(RouterLinkStub).props().to).toBe('/events/4');
  });

  it('shows one toast per registration, without who registered', async () => {
    const wrapper = mountStack();

    FakeEventSource.last.send({ type: 'registration.created', data: { eventId: 4, eventTitle: 'Demo Day' } });
    await flushPromises();

    expect(wrapper.findAll('.toast')).toHaveLength(1);
    expect(wrapper.text()).toContain('Someone just registered for Demo Day');
  });

  it('hides a toast after a few seconds or when closed', async () => {
    const wrapper = mountStack();
    FakeEventSource.last.send({ type: 'event.created', data: { id: 1, title: 'A' } });
    FakeEventSource.last.send({ type: 'event.created', data: { id: 2, title: 'B' } });
    await flushPromises();

    await wrapper.find('.toast__close').trigger('click');
    expect(wrapper.findAll('.toast')).toHaveLength(1);

    vi.advanceTimersByTime(6000);
    await flushPromises();
    expect(wrapper.findAll('.toast')).toHaveLength(0);
  });

  it('ignores notification types it does not know', async () => {
    const wrapper = mountStack();

    FakeEventSource.last.send({ type: 'something.else', data: {} });
    await flushPromises();

    expect(wrapper.findAll('.toast')).toHaveLength(0);
  });
});
