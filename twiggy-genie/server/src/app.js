import cors from 'cors';
import express from 'express';
import { getPool } from './db/pool.js';
import { errorHandler } from './commerce/middleware/errorHandler.js';
import authRoutes from './commerce/routes/authRoutes.js';
import cartRoutes from './commerce/routes/cartRoutes.js';
import evalRoutes from './commerce/routes/evalRoutes.js';
import orderRoutes from './commerce/routes/orderRoutes.js';
import profileRoutes from './commerce/routes/profileRoutes.js';
import restaurantRoutes from './commerce/routes/restaurantRoutes.js';
import agentRoutes from './agent/agentRoutes.js';
import { createMcpRouter } from './mcp/mcpRouter.js';

/**
 * Creates and configures the Express application for Twiggy Genie Commerce API & MCP Server.
 */
export function createApp() {
  const app = express();

  app.use(
    cors({
      exposedHeaders: ['Mcp-Session-Id'],
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    await getPool().query('SELECT 1');
    res.status(200).json({ status: 'ok', service: 'twiggy-genie-commerce-api' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/eval', evalRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/restaurants', restaurantRoutes);
  app.use('/api/cart', cartRoutes);
  app.use('/api/carts', cartRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/agent', agentRoutes);
  app.use('/mcp', createMcpRouter());

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Endpoint not found.',
      },
    });
  });

  app.use(errorHandler);
  return app;
}
