import { notFound, conflict } from '../errors/AppError.mjs';

const isPast = (event, now) => new Date(event.startsAt) < now;

// Short version of an event for an AI assistant: the fields it needs to answer, nothing more.
const summary = ({ id, title, location, startsAt, capacity }) => ({ id, title, location, startsAt, capacity });

// What an AI assistant can do through MCP. It reuses the event and registration services,
// so the same rules apply (event full, already registered) and the cache and notifications keep working.
export function createAssistantService({ eventService, registrationService }) {
  async function findEvent(ref) {
    if (typeof ref === 'number') return eventService.getById(ref);

    const search = ref.toLowerCase();
    const all = await eventService.list();
    const exact = all.filter((event) => event.title.toLowerCase() === search);
    const matches = exact.length ? exact : all.filter((event) => event.title.toLowerCase().includes(search));

    if (matches.length === 0) throw notFound(`No event found with a title like "${ref}"`);
    if (matches.length > 1) {
      const titles = matches.map((event) => `${event.title} (id ${event.id})`).join(', ');
      throw conflict(`More than one event matches "${ref}": ${titles}. Use the id.`);
    }
    return matches[0];
  }

  return {
    async listUpcoming(now = new Date()) {
      const all = await eventService.list();
      return all.filter((event) => !isPast(event, now)).map(summary);
    },

    async listPast(now = new Date()) {
      const all = await eventService.list();
      // Most recent first: "what happened lately" is the usual question.
      return all.filter((event) => isPast(event, now)).reverse().map(summary);
    },

    async register({ event: ref, name, email }) {
      const event = await findEvent(ref);
      const registration = await registrationService.register(event.id, { name, email });
      return { registrationId: registration.id, event: summary(event), name: registration.name, email: registration.email };
    }
  };
}
