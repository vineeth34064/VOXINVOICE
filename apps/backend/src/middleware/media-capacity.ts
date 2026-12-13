import type { Request, RequestHandler, Response } from 'express';

const uploadDeadlineMs = 60_000;

export function createMediaCapacity(limit: number): {
  admit: RequestHandler;
  run: (handler: (req: Request, res: Response) => Promise<void>) => RequestHandler;
} {
  let active = 0;
  const reservations = new WeakMap<Request, { processing: boolean; received: () => void; release: () => void }>();

  const admit: RequestHandler = (req, res, next) => {
    if (active >= limit) {
      res.set('Retry-After', '5').status(503).json({ userMessage: 'Audio and bill processing is busy. Try again shortly.' });
      return;
    }
    active++;
    const deadline = setTimeout(() => {
      res.once('finish', () => req.destroy());
      res.set('Connection', 'close').status(408).json({ userMessage: 'The upload took too long. Check your connection and try again.' });
    }, uploadDeadlineMs);
    deadline.unref();
    const received = () => clearTimeout(deadline);
    const release = () => {
      received();
      if (reservations.delete(req)) active--;
    };
    const reservation = { processing: false, received, release };
    reservations.set(req, reservation);
    const releaseUpload = () => { if (!reservation.processing) release(); };
    res.once('finish', releaseUpload);
    res.once('close', releaseUpload);
    next();
  };

  function run(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
    return async (req, res, next) => {
      const reservation = reservations.get(req);
      if (!reservation || res.destroyed) return;
      reservation.processing = true;
      reservation.received();
      try {
        await handler(req, res);
      } catch (error) {
        next(error);
      } finally {
        reservation.release();
      }
    };
  }

  return { admit, run };
}
