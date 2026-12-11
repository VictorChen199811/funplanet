import { Router } from 'express';
import { DECORATION_ORIGIN_LIMIT, GAMES, HALL_OF_FAME_CATEGORIES, ICHIBAN_LISTS, MANUAL_BOARDS } from '@funplanet/shared';
import { z } from 'zod';
import { badRequest, handle, idParam, parse } from '../http.js';
import { currentSeason } from '../services/config.js';
import { publicCaches } from '../publicCache.js';
import { getEventDetailBase, listEvents, withViewer } from '../services/events.js';
import { playerProfile, playerRankings, seasonActivity, teamRankings } from '../services/rankings.js';
import { boardRankings } from '../services/staffBoards.js';
import { decorationOrigins } from '../services/decorationOrigins.js';
import { hallOfFameBoard, hallOfFameDetail } from '../services/hallOfFame.js';
import { ichibanBoard } from '../services/ichiban.js';
import { readHiddenGames } from '../services/features.js';
import { titleBoard } from '../services/titles.js';
import { teamDirectory, teamProfile } from '../services/teamGuild.js';
import { challengeLadder, listChallenges, playerChallenges } from '../services/challenges.js';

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
  '/events',
  handle(async (req, res) => {
    const q = parse(filterSchema, req.query);
    const [list, hidden] = await Promise.all([
      publicCaches(req).eventLists.get(`${q.season ?? ''}|${q.venue ?? ''}`, async () => {
        const current = q.season ? null : await currentSeason();
        return listEvents({ seasonId: q.season ?? current?.id, venueId: q.venue });
      }),
      readHiddenGames(),
    ]);
    // 後台關掉的遊戲不列在前台；直接開賽事網址仍看得到
    res.json(hidden.length ? list.filter((e) => !hidden.includes(e.game)) : list);
  }),
);

publicRouter.get(
  '/events/:id',
  handle(async (req, res) => {
    const id = idParam(req);
    const base = await publicCaches(req).eventDetails.get(id, () => getEventDetailBase(id));
    res.json(withViewer(base, req.member?.id ?? null));
  }),
);

publicRouter.get(
  '/players/:id',
  handle(async (req, res) => {
    res.json(await playerProfile(idParam(req)));
  }),
);

/* 館主挑戰：進度公開；登入時列表會附上自己的進度 */
publicRouter.get(
  '/challenges',
  handle(async (req, res) => {
    res.set('cache-control', 'private, no-cache');
    res.json(await listChallenges(req.member?.id ?? null));
  }),
);

publicRouter.get(
  '/challenges/:id/ladder',
  handle(async (req, res) => {
    res.json(await challengeLadder(idParam(req)));
  }),
);

publicRouter.get(
  '/players/:id/challenges',
  handle(async (req, res) => {
    res.json(await playerChallenges(idParam(req)));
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

/** 找戰隊：帳號頁挑選要申請的戰隊；路徑不放在 /teams 底下，免得和 /teams/:id 撞在一起 */
publicRouter.get(
  '/team-directory',
  handle(async (_req, res) => {
    res.json(await teamDirectory());
  }),
);

/** 公開戰隊頁：介紹、招募狀態、本季名次與隊員貢獻 */
publicRouter.get(
  '/teams/:id',
  handle(async (req, res) => {
    res.json(await teamProfile(idParam(req)));
  }),
);

publicRouter.get(
  '/boards/:board',
  handle(async (req, res) => {
    const board = parse(z.enum(MANUAL_BOARDS), req.params.board);
    const q = parse(z.object({ season: z.coerce.number().int().positive().optional() }), req.query);
    res.json(await boardRankings(await resolveSeason(q.season), board));
  }),
);

publicRouter.get(
  '/ichiban/:list',
  handle(async (req, res) => {
    const list = parse(z.enum(ICHIBAN_LISTS), req.params.list);
    const q = parse(z.object({ season: z.coerce.number().int().positive().optional() }), req.query);
    res.json(await ichibanBoard(await resolveSeason(q.season), list));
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

publicRouter.get(
  '/hall-of-fame',
  handle(async (req, res) => {
    const q = parse(z.object({ category: z.enum(HALL_OF_FAME_CATEGORIES).default('individual') }), req.query);
    res.json(await publicCaches(req).hallOfFame.get(q.category, () => hallOfFameBoard(q.category)));
  }),
);

publicRouter.get(
  '/hall-of-fame/:id',
  handle(async (req, res) => {
    res.json(await hallOfFameDetail(idParam(req)));
  }),
);

/** 裝飾出處：keys 以逗號分隔，例如 frame:abc,title:events-1,teamFrame:1 */
publicRouter.get(
  '/decoration-origins',
  handle(async (req, res) => {
    const q = parse(z.object({ keys: z.string().max(4000).default('') }), req.query);
    const keys = q.keys.split(',').map((key) => key.trim()).filter(Boolean);
    if (keys.length > DECORATION_ORIGIN_LIMIT) throw badRequest(`一次最多查 ${DECORATION_ORIGIN_LIMIT} 個裝飾`);
    res.json(await decorationOrigins(keys));
  }),
);
