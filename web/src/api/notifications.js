// Live messages from the API (Server-Sent Events). EventSource reconnects by itself
// when the connection drops, so a sleeping laptop or a redeploy doesn't need extra code.
export function listenToNotifications(onNotification) {
  const source = new EventSource('/api/notifications');
  source.onmessage = (message) => onNotification(JSON.parse(message.data));
  return () => source.close();
}
