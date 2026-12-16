import type { NextFunction, Response } from 'express';
import type { FrameworkRequest } from '../HttpServer.ts';
import AbstractMiddleware from './AbstractMiddleware.ts';

class RequestLogger extends AbstractMiddleware {
  static get description() {
    return 'Log info about the request';
  }

  async middleware(req: FrameworkRequest, res: Response, next: NextFunction) {
    const startTime = performance.now();
    // Both the path and query may contain credentials. The registered
    // template only becomes available after route matching.
    const method = req.method;
    // Probes hit the built-in Health controller (default mount) every few
    // seconds: log them only when they fail.
    const isProbe = req.path.startsWith('/health/');
    if (!isProbe) {
      this.logger?.info(`Request [${method}]`);
    }
    res.on('finish', () => {
      if (isProbe && res.statusCode < 400) {
        return;
      }
      const end = performance.now();
      const route =
        typeof req.route?.path === 'string' ? req.route.path : 'unmatched';
      this.logger?.[isProbe ? 'warn' : 'info'](
        `Finished request [${method}] ${route}. Status: ${res.statusCode}.  [${(end - startTime).toFixed(2)} ms]`,
      );
    });
    next();
  }
}

export default RequestLogger;
