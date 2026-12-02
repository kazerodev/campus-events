const HEARTBEAT_MS = 25000;

// Server-Sent Events: the browser keeps one GET request open and we write a message for every event.
export function createNotificationController(bus) {
  return {
    stream(req, res) {
      res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        // Tells a proxy (nginx, LiteSpeed) not to buffer, otherwise the toasts arrive late or all at once.
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      res.write('retry: 3000\n\n');

      const unsubscribe = bus.subscribe((notification) => {
        res.write(`data: ${JSON.stringify(notification)}\n\n`);
      });

      // A comment line every 25 s, so proxies don't close a connection that looks idle.
      const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    }
  };
}
