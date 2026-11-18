import { Router } from 'express';
import { GAMES } from '@funplanet/shared';
import { z } from 'zod';
import { badRequest, handle, idParam, parse } from '../http.js';
import { currentSeason, getPublicConfig } from '../services/config.js';
import { getEventDetail, listEvents } from '../services/events.js';
import { getBoard } from '../services/matches.js';
import { playerProfile, playerRankings, seasonActivity, teamRankings } from '../services/rankings.js';
import { titleBoard } from '../services/titles.js';

const filterSchema = z.object({
  season: z.coerce.number().int().positive().optional(),
  venue: z.string().max(40).optional(),
  game: z.enum(GAMES).default('beyblade'),
});

async function resolveSeason(season?: number): Promise<number> {
  if (season) return season;
  const current = await currentSeason();
  if (!current) throw badRequest('尚未建立賽季');
  return current.id;
}

export const publicRouter = Router();

publicRouter.use((_req, res, next) => {
  res.set('cache-control', 'no-store');
  next();
});

publicRouter.get(
  '/config',
  handle(async (_req, res) => {
    res.json(await getPublicConfig());
  }),
);

publicRouter.get(
  '/events',
  handle(async (req, res) => {
    const q = parse(filterSchema, req.query);
    const current = q.season ? null : await currentSeason();
    res.json(await listEvents({ seasonId: q.season ?? current?.id, venueId: q.venue }));
  }),
);

publicRouter.get(
  '/events/:id',
  handle(async (req, res) => {
    res.json(await getEventDetail(idParam(req), req.member?.id ?? null));
  }),
);

publicRouter.get(
  '/events/:id/board',
  handle(async (req, res) => {
    res.json(await getBoard(idParam(req)));
  }),
);

publicRouter.get(
  '/players/:id',
  handle(async (req, res) => {
    res.json(await playerProfile(idParam(req)));
  }),
);

publicRouter.get(
  '/rankings',
  handle(async (req, res) => {
    const q = parse(filterSchema, req.query);
    res.json(await playerRankings({ seasonId: await resolveSeason(q.season), venueId: q.venue, game: q.game }));
  }),
);

publicRouter.get(
  '/teams',
  handle(async (req, res) => {
    const q = parse(filterSchema, req.query);
    res.json(await teamRankings({ seasonId: await resolveSeason(q.season), venueId: q.venue, game: q.game }));
  }),
);

publicRouter.get(
  '/titles',
  handle(async (req, res) => {
    res.json(await titleBoard(req.member?.id ?? null));
  }),
);

publicRouter.get(
  '/activities',
  handle(async (req, res) => {
    const q = parse(filterSchema, req.query);
    res.json(await seasonActivity(await resolveSeason(q.season)));
  }),
);
