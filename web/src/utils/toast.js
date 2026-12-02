// Turns a notification from the API into the text of a toast, or null for a type we don't show.
export function toToast({ type, data }) {
  if (type === 'event.created') {
    return { text: `New event: ${data.title}`, eventId: data.id };
  }
  if (type === 'registration.created') {
    return { text: `Someone just registered for ${data.eventTitle}`, eventId: data.eventId };
  }
  return null;
}
