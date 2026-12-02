import { conflict, notFound } from '../errors/AppError.mjs';

export function createRegistrationService({ events, registrations, cache, mailer, logger, bus }) {
  let queue = Promise.resolve();

  // Two people must not get the last seat at the same time, so registrations run one by one.
  function oneAtATime(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function getEventOrFail(id) {
    const event = await events.findById(id);
    if (!event) throw notFound(`Event with id ${id} not found`);
    return event;
  }

  // Promise.resolve().then() also catches a mailer that throws right away instead of rejecting,
  // otherwise that error would turn a stored registration into a 500.
  function sendConfirmation(event, registration) {
    Promise.resolve()
      .then(() => mailer.sendRegistrationConfirmation({ email: registration.email, name: registration.name, event }))
      .catch((err) => logger.warn('confirmation mail failed', { registrationId: registration.id, error: err.message }));
  }

  async function saveRegistration(eventId, { name, email }) {
    const event = await getEventOrFail(eventId);

    if (await registrations.exists(eventId, email)) {
      throw conflict(`${email} is already registered for this event`);
    }

    const registered = await registrations.countByEvent(eventId);
    if (registered >= event.capacity) {
      throw conflict('Event is full');
    }

    const registration = await registrations.create({ eventId, name, email });
    cache.clear();
    logger.info('new registration', { eventId, registrationId: registration.id });
    // Every browser sees this, so only the event goes in, never who registered.
    bus.publish('registration.created', { eventId: event.id, eventTitle: event.title });

    sendConfirmation(event, registration);
    return registration;
  }

  return {
    listForEvent(eventId) {
      return cache.getOrSet(`events:${eventId}:registrations`, async () => {
        await getEventOrFail(eventId);
        return registrations.findByEvent(eventId);
      });
    },

    register(eventId, data) {
      return oneAtATime(() => saveRegistration(eventId, data));
    }
  };
}
