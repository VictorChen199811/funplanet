import type { ShopProduct } from '@funplanet/shared';

/**
 * 商品類型由有沒有綁定裝飾決定，不另外存欄位：數位商品兌換後立即套用，實體商品到櫃台領取。
 * 組合包只有全部都是裝飾才算數位，有任何一件要到櫃台領就算實體。
 */
export const PRODUCT_TYPES = ['digital', 'physical'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  digital: '數位商品',
  physical: '實體商品',
};

export function productType(p: Pick<ShopProduct, 'avatarFrameId' | 'customTitleId' | 'rankingBarId' | 'bundleItems'>): ProductType {
  if (p.bundleItems) return p.bundleItems.length > 0 && p.bundleItems.every((i) => i.decoration) ? 'digital' : 'physical';
  return p.avatarFrameId || p.customTitleId || p.rankingBarId ? 'digital' : 'physical';
}
