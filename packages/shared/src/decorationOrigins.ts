/**
 * 裝飾的出處：能在點數商城買到的連到商品；買不到的說明從哪裡來。
 * 系統沒有記錄每位選手實際怎麼拿到，出處依裝飾本身推斷。
 */
export type DecorationOriginKind = 'shop' | 'achievement' | 'team' | 'season' | 'event' | 'limited';

export interface DecorationOrigin {
  kind: DecorationOriginKind;
  /** 裝飾名稱；找不到（已刪除）時為 null */
  name: string | null;
  /** 取得方式的說明，例如「120 點」「參加《夏季盃》獲得」「完成第 1 場有效賽事。」 */
  label: string;
  /** 站內連結；沒有可連的地方時為 null */
  href: string | null;
}

/** 詳細資訊視窗的「取得方式」標題 */
export const DECORATION_ORIGIN_KIND_LABELS: Record<DecorationOriginKind, string> = {
  shop: '點數商城兌換',
  achievement: '成就解鎖',
  team: '戰隊名次',
  season: '賽季獎勵',
  event: '賽事獎勵',
  limited: '限定發放',
};

/** 查詢與回傳用的鍵 */
export const decorationKey = {
  /** 限定（後台上傳）頭像框 */
  frame: (id: string) => `frame:${id}`,
  /** 裝飾稱號 */
  customTitle: (id: string) => `customTitle:${id}`,
  /** 姓名條 */
  bar: (id: string) => `bar:${id}`,
  /** 成就稱號與它的成就頭像框 */
  title: (id: string) => `title:${id}`,
  /** 戰隊前三名頭像框 */
  teamFrame: (rank: 1 | 2 | 3) => `teamFrame:${rank}`,
} as const;

export type DecorationOrigins = Record<string, DecorationOrigin>;

/** 一次最多查幾個 */
export const DECORATION_ORIGIN_LIMIT = 80;
