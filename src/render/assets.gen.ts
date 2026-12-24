// 由 scripts/assets.py 生成，请勿手改
/** 贴图数组各层：名称、平均色（线性）、一张图覆盖的实际尺寸（米） */
export const LAYERS = [
  { name: 'brick', mean: [0.3955, 0.1733, 0.0907], size: 3.0 },
  { name: 'concrete', mean: [0.262, 0.2332, 0.1592], size: 2.71 },
  { name: 'steel', mean: [0.0233, 0.0492, 0.0736], size: 2.5 },
  { name: 'wood', mean: [0.1179, 0.0727, 0.0436], size: 1.8 },
  { name: 'rust', mean: [0.2302, 0.0944, 0.0076], size: 1.35 },
  { name: 'tile', mean: [0.2812, 0.0782, 0.0244], size: 2.5 },
  { name: 'plaster', mean: [0.2232, 0.202, 0.1631], size: 1.0 },
  { name: 'worn', mean: [0.2959, 0.229, 0.1741], size: 1.85 },
  { name: 'rubble', mean: [0.235, 0.1946, 0.1544], size: 2.0 },
  { name: 'stain', mean: [0.252, 0.2202, 0.1535], size: 2.16 },
  { name: 'sheet', mean: [0.0922, 0.0906, 0.0768], size: 2.7 },
  { name: 'asphalt', mean: [0.2357, 0.2202, 0.2085], size: 4.04 },
  { name: 'dirt', mean: [0.1532, 0.0953, 0.0456], size: 1.3 },
  { name: 'gravel', mean: [0.2712, 0.2149, 0.1374], size: 3.0 },
  { name: 'grass', mean: [0.2745, 0.2024, 0.091], size: 2.0 },
  { name: 'paving', mean: [0.1944, 0.1602, 0.1225], size: 1.8 },
] as const;
