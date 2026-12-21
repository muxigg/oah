export type SpeciesId =
  | 'goose'
  | 'beaver'
  | 'bowerbird'
  | 'woodpecker'
  | 'owl'
  | 'crow'
  | 'bee'
  | 'squirrel'
  | 'fox'
  | 'hare'
  | 'hedgehog'
  | 'otter';

export interface SpeciesMeta {
  id: SpeciesId;
  callName: string;
  latin: string;
  accent: string;
  soft: string;
  fieldNote: string;
}

export const BUILTIN_SPECIES_ORDER: SpeciesId[] = [
  'goose',
  'beaver',
  'bowerbird',
  'woodpecker',
  'owl',
  'crow',
  'bee',
  'squirrel',
];

/** Extra natures for custom roles; they deliberately have no built-in role or mission. */
export const EXTENDED_SPECIES_ORDER: SpeciesId[] = ['fox', 'hare', 'hedgehog', 'otter'];

export const SPECIES_ORDER: SpeciesId[] = [...BUILTIN_SPECIES_ORDER, ...EXTENDED_SPECIES_ORDER];

export const SPECIES: Record<SpeciesId, SpeciesMeta> = {
  goose: {
    id: 'goose',
    callName: '大雁',
    latin: 'Anser sp.',
    accent: '#4F7183',
    soft: '#DDE9EA',
    fieldNote: '雁阵轮换领航，没有哪一只永远在前面。',
  },
  beaver: {
    id: 'beaver',
    callName: '河狸',
    latin: 'Castor sp.',
    accent: '#9A5B2E',
    soft: '#F0DCC5',
    fieldNote: '自然的工程师，用树枝和耐心改变河流。',
  },
  bowerbird: {
    id: 'bowerbird',
    callName: '园丁鸟',
    latin: 'Ptilonorhynchus violaceus',
    accent: '#355D8E',
    soft: '#DDE6F1',
    fieldNote: '搭建求偶亭，再用蓝色宝贝认真布置。',
  },
  woodpecker: {
    id: 'woodpecker',
    callName: '啄木鸟',
    latin: 'Picidae',
    accent: '#A74833',
    soft: '#F3DDD2',
    fieldNote: '敲一敲树皮，把躲在里面的虫子找出来。',
  },
  owl: {
    id: 'owl',
    callName: '猫头鹰',
    latin: 'Strigiformes',
    accent: '#65527A',
    soft: '#E8E0EE',
    fieldNote: '在夜里睁大眼睛，看清别人漏掉的角落。',
  },
  crow: {
    id: 'crow',
    callName: '乌鸦',
    latin: 'Corvus sp.',
    accent: '#3D5552',
    soft: '#DCE6E0',
    fieldNote: '会使用工具，也会把问题的答案翻出来。',
  },
  bee: {
    id: 'bee',
    callName: '蜜蜂',
    latin: 'Apis sp.',
    accent: '#A8781F',
    soft: '#F5E7BD',
    fieldNote: '每一格蜂巢，都是一次认真完成的交付。',
  },
  squirrel: {
    id: 'squirrel',
    callName: '松鼠',
    latin: 'Sciuridae',
    accent: '#A45F36',
    soft: '#F0DCCA',
    fieldNote: '把重要的东西藏好，下次一定找得到。',
  },
  fox: {
    id: 'fox',
    callName: '狐狸',
    latin: 'Vulpes vulpes',
    accent: '#B25A32',
    soft: '#F4DFCB',
    fieldNote: '脚步轻，耳朵灵，喜欢绕着问题多看一圈再出手。',
  },
  hare: {
    id: 'hare',
    callName: '野兔',
    latin: 'Lepus europaeus',
    accent: '#8D7954',
    soft: '#EFE6D3',
    fieldNote: '耳朵长，动作快，总能先听见风向里的细小变化。',
  },
  hedgehog: {
    id: 'hedgehog',
    callName: '刺猬',
    latin: 'Erinaceus europaeus',
    accent: '#7C5A42',
    soft: '#EDE2D3',
    fieldNote: '外表有刺，心里柔软，习惯一步一步把角落翻清楚。',
  },
  otter: {
    id: 'otter',
    callName: '水獭',
    latin: 'Lutra lutra',
    accent: '#4E7B81',
    soft: '#DCE9E7',
    fieldNote: '顺着水流找缝隙，也愿意把找到的好东西带给同伴。',
  },
};

export function isSpeciesId(value: unknown): value is SpeciesId {
  return typeof value === 'string' && (SPECIES_ORDER as string[]).includes(value);
}
