// Older style exports predate the album limits.
const legacyAlbumLimits = {albumMaxWidth:900,albumMaxHeight:760};

export const groups = {
  球形: [
    ['heightRatio', '南北比例', 85, 115, .5],
    ['shoulders', '肩部平缓度', 0, 18, .1],
    ['asymmetry', '左右不对称', 0, 8, .1],
    ['ripple', '边沿起伏', 0, 5, .1],
    ['size', '画面占比', 70, 120, 1],
  ],
  笔触: [
    ['rimWeight', '球沿线宽', 0, 250, 5],
    ['rimGaps', '球沿断墨', 0, 100, 1],
    ['coastWeight', '海岸线宽', 0, 250, 5],
    ['waveDensity', '浪纹密度', 0, 200, 5],
    ['waveWeight', '浪纹线宽', 20, 250, 5],
  ],
  配色: [['ocean', '海洋'], ['land', '陆地'], ['waveInk', '浪纹']],
  描线: [
    ['rimInk', '球沿断线'],
    ['coastBaseInk', '海岸底线'],
    ['coastInk', '海岸笔色'],
    ['bubbleEdgeInk', '地名气泡描边'],
  ],
  相册气泡: [
    ['albumMaxWidth','外框最大宽度',280,1600,1,'px'],
    ['albumMaxHeight','外框最大高度',240,1400,1,'px'],
  ],
};

export const styleDraftKey = 'open-friendship-globe.style.v1';

export function readStyle(data, defaults = {}) {
  // Drafts and exports created before the ink controls have no ink fields.
  const values = Object.fromEntries(groups.描线.map(([key]) => [key, defaults[key]]));
  for (const [key] of groups.相册气泡) values[key] = defaults[key] ?? legacyAlbumLimits[key];
  // Use the former light stroke as the shared ink when loading a three-color palette.
  if (data?.coastLightInk !== undefined) values.coastInk = data.coastLightInk;
  for (const [key, label, min, max] of Object.values(groups).flat()) {
    const value = data?.[key] === undefined ? values[key] : data[key];
    const valid = min === undefined
      ? typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
      : Number.isFinite(value) && value >= min && value <= max;
    if (!valid) throw new Error('请检查参数「' + label + '」');
    values[key] = value;
  }
  const landscapeInk = data?.landscapeInk ?? defaults.landscapeInk;
  if (landscapeInk !== undefined) {
    if (typeof landscapeInk !== 'string' || !/^#[0-9a-f]{6}$/i.test(landscapeInk)) throw Error('无效的地貌笔色');
    values.landscapeInk = landscapeInk;
  }
  return values;
}
