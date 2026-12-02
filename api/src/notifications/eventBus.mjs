import { EventEmitter } from 'node:events';

// Services publish what happened, the SSE controller forwards it to every open browser.
// The services don't know about HTTP, they only call publish().
export function createEventBus() {
  const emitter = new EventEmitter();
  // Every open browser tab adds one listener, so the default limit of 10 is too low.
  emitter.setMaxListeners(0);

  return {
    publish(type, data) {
      emitter.emit('notification', { type, data });
    },

    subscribe(listener) {
      emitter.on('notification', listener);
      return () => emitter.off('notification', listener);
    }
  };
}
