import { Router } from 'express';
import { eventRoutes } from './eventRoutes.mjs';

export function apiRoutes(controllers) {
  const router = Router();

  router.get('/health', controllers.health.get);
  router.get('/stats', controllers.stats.get);
  router.use('/events', eventRoutes(controllers));
  router.get('/notifications', controllers.notifications.stream);

  router.post('/mcp', controllers.mcp.post);
  router.get('/mcp', controllers.mcp.notAllowed);
  router.delete('/mcp', controllers.mcp.notAllowed);

  return router;
}
