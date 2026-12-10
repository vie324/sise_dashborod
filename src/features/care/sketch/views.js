// ============================================================
// 骨格図（si'se のカウンセリングシート・お客様カルテの図）
// ------------------------------------------------------------
// public/images/karte/ の画像（カルテの PDF から取り出し、拡大して線を整えたもの。縦横の比はもとの絵のまま）。
// sides: 図の下の左端・右端に出すお客様の左右（正面は向かって左がお客様の右、背中はその逆）
// ============================================================

export const SKETCH_VIEWS = [
  { id: 'body-front', group: '全身', label: '正面', src: '/images/karte/body-front.png', w: 432, h: 1448, sides: ['右', '左'] },
  { id: 'body-side', group: '全身', label: '横', src: '/images/karte/body-side.png', w: 222, h: 1442 },
  { id: 'body-back', group: '全身', label: '背中', src: '/images/karte/body-back.png', w: 430, h: 1442, sides: ['左', '右'] },
  { id: 'head-front', group: '頭', label: '正面', src: '/images/karte/head-front.png', w: 531, h: 846, sides: ['右', '左'] },
  { id: 'head-side', group: '頭', label: '横', src: '/images/karte/head-side.png', w: 717, h: 825 },
];

export const viewById = (id) => SKETCH_VIEWS.find((v) => v.id === id) || SKETCH_VIEWS[0];

/** 「全身（正面）」のような図の名前 */
export const viewTitle = (v) => `${v.group}（${v.label}）`;
