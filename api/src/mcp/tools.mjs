import { z } from 'zod';
import { validationError } from '../errors/AppError.mjs';
import { registerToolInput } from '../validation/schemas.mjs';

const noInput = z.object({});

function parse(schema, args) {
  const result = schema.safeParse(args ?? {});
  if (!result.success) {
    throw validationError(result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })));
  }
  return result.data;
}

// The description is what the AI reads to decide which tool fits the question, so it is written for the AI.
export function createTools(assistantService) {
  const tools = [
    {
      name: 'list_upcoming_events',
      description: 'Get all campus events that have not started yet, soonest first.',
      schema: noInput,
      run: () => assistantService.listUpcoming()
    },
    {
      name: 'list_past_events',
      description: 'Get all campus events that already took place, most recent first.',
      schema: noInput,
      run: () => assistantService.listPast()
    },
    {
      name: 'register_for_event',
      description:
        'Register one person for a campus event. "event" is the event id or (part of) its title. ' +
        'To register several people, call this tool once per person. Needs the name and email of the person.',
      schema: registerToolInput,
      run: (args) => assistantService.register(args)
    }
  ];

  return {
    list() {
      return tools.map(({ name, description, schema }) => ({
        name,
        description,
        inputSchema: z.toJSONSchema(schema, { io: 'input' })
      }));
    },

    find(name) {
      const tool = tools.find((t) => t.name === name);
      return tool && { run: (args) => tool.run(parse(tool.schema, args)) };
    }
  };
}
