import { listAvatarFrames } from './avatarFrames.js';
import { listTeamRankingBars } from './teamRankingBars.js';
import { normalizeIchibanSettings, type PublicConfig, type RankingBanners, type Season, type SiteNotice, type StaffSiteNotice, type TeamSummary, type Venue } from '@funplanet/shared';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { seasons, siteNotice, teams, venues } from '../db/schema.js';
import { env, googleEnabled, pushEnabled } from '../env.js';
import { enabledIchibanLists } from './ichiban.js';
import { readFeatures, readHiddenGames } from './features.js';

function asSlots(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object') {
    const rec = value as Record<string, number>;
    return rec.taipei ?? Object.values(rec)[0] ?? 0;
  }
  return 0;
}

export function toSeason(row: typeof seasons.$inferSelect): Season {
  return {
    id: row.id,
    name: row.name,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    announcement: row.announcement,
    posterUrl: logoUrl(row.posterPath),
    rankingBanners: Object.fromEntries(
      Object.entries(row.rankingBanners ?? {}).flatMap(([slot, file]) => (file ? [[slot, logoUrl(file)!]] : [])),
    ) as RankingBanners,
    qualifiers: { individual: asSlots(row.qualifiers.individual), team: asSlots(row.qualifiers.team) },
    teamScoringLimit: row.teamScoringLimit,
    titleShortName: row.titleShortName,
    openForEvents: row.openForEvents,
    ichibanLists: enabledIchibanLists(normalizeIchibanSettings(row.ichibanSettings)),
  };
}

export async function siteVenue(ex: Executor = db): Promise<Venue | null> {
  const rows = await listVenues(ex);
  return rows[0] ?? null;
}

export function logoUrl(path: string | null): string | null {
  return path ? `/uploads/${path}` : null;
}

export function toTeamSummary(row: typeof teams.$inferSelect): TeamSummary {
  return { id: row.id, name: row.name, venueId: row.venueId, logoUrl: logoUrl(row.logoPath), recruiting: row.recruiting };
}

export async function listVenues(ex: Executor = db): Promise<Venue[]> {
  const rows = await ex.select().from(venues).orderBy(asc(venues.sort), asc(venues.id));
  return rows.map((v) => ({ id: v.id, name: v.name, address: v.address }));
}

/** 目前日期所在的賽季；沒有時取最近開始的一季 */
export async function currentSeason(ex: Executor = db, now = new Date()) {
  const [active] = await ex
    .select()
    .from(seasons)
    .where(and(lte(seasons.startsAt, now), gte(seasons.endsAt, now)))
    .orderBy(desc(seasons.startsAt))
    .limit(1);
  if (active) return active;
  const [latest] = await ex.select().from(seasons).orderBy(desc(seasons.startsAt)).limit(1);
  return latest ?? null;
}

type NoticeRow = typeof siteNotice.$inferSelect;

export async function readSiteNotice(ex: Executor = db): Promise<NoticeRow> {
  const [row] = await ex.select().from(siteNotice).where(eq(siteNotice.id, 1));
  if (row) return row;
  const [created] = await ex.insert(siteNotice).values({ id: 1 }).returning();
  return created!;
}

export function toStaffNotice(row: NoticeRow): StaffSiteNotice {
  return {
    active: row.active,
    title: row.title,
    body: row.body,
    imageUrl: logoUrl(row.imagePath),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPublicNotice(row: NoticeRow): SiteNotice | null {
  if (!row.active || (!row.title.trim() && !row.body.trim() && !row.imagePath)) return null;
  return { title: row.title, body: row.body, imageUrl: logoUrl(row.imagePath), updatedAt: row.updatedAt.toISOString() };
}

export async function getPublicConfig(): Promise<PublicConfig> {
  const [venueRows, seasonRows, teamRows, current, notice, features, hiddenGames] = await Promise.all([
    listVenues(),
    db.select().from(seasons).orderBy(desc(seasons.startsAt)),
    db.select().from(teams).where(eq(teams.active, true)).orderBy(asc(teams.name)),
    currentSeason(),
    readSiteNotice(),
    readFeatures(),
    readHiddenGames(),
  ]);
  return {
    avatarFrames: await listAvatarFrames(),
    teamRankingBars: await listTeamRankingBars(),
    venues: venueRows,
    seasons: seasonRows.map(toSeason),
    currentSeasonId: current?.id ?? null,
    teams: teamRows.map(toTeamSummary),
    notice: toPublicNotice(notice),
    googleEnabled: googleEnabled(),
    devLoginEnabled: env.devLogin,
    pushPublicKey: pushEnabled() ? env.vapidPublicKey : null,
    features,
    hiddenGames,
  };
}
